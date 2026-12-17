import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash } from 'argon2';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { MailSender } from '../../common/mail/mail-sender.js';
import { MailErrors } from '../../common/mail/mail.errors.js';
import { AdminActivityLogsService } from '../admin-activity-logs/admin-activity-logs.service.js';
import { AdminLoginHistoriesService } from '../admin-login-histories/admin-login-histories.service.js';
import { TwoFactorService } from '../two-factor/two-factor.service.js';
import { UsersService } from '../users/users.service.js';
import { VerificationsService } from '../verifications/verifications.service.js';
import { AuthService, maskLoginId } from './auth.service.js';
import { LoginResDto } from './dto/res/login-res.dto.js';
import { UserStatus } from '../../generated/prisma/enums.js';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('AuthService', () => {
  const refreshToken = {
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn(),
  };
  const passwordResetToken = {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn(),
  };
  const adminProfile = { findUnique: vi.fn(), updateMany: vi.fn() };
  const prisma = {
    refreshToken,
    passwordResetToken,
    adminProfile,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof authTx) => Promise<unknown>)(authTx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  } as unknown as PrismaService;
  const pushInstallation = { updateMany: vi.fn() };
  const authTx = {
    $queryRaw: vi.fn(),
    user: { updateMany: vi.fn(), findUnique: vi.fn() },
    refreshToken,
    pushInstallation,
    passwordResetToken,
    adminProfile,
  };
  const signAsync = vi.fn().mockResolvedValue('access-token');
  const jwtService = { signAsync } as unknown as JwtService;
  const config = {
    get: (key: string) =>
      ({
        JWT_ACCESS_EXPIRES_IN: 900,
        JWT_REFRESH_EXPIRES_IN_DAYS: 14,
        PASSWORD_RESET_URL: 'http://localhost:5173/password-reset',
        ADMIN_PASSWORD_RESET_URL: 'http://localhost:5173/admin/password-reset',
      })[key],
  } as unknown as ConfigService<never, true>;
  const findByLoginId = vi.fn();
  const findById = vi.fn();
  const recordLoginFailure = vi.fn();
  const recordLoginSuccess = vi.fn();
  const findByEmail = vi.fn();
  const changePassword = vi.fn();
  const usersService = {
    findByLoginId,
    findById,
    findByEmail,
    recordLoginFailure,
    recordLoginSuccess,
    changePassword,
  } as unknown as UsersService;
  const confirmEmailCode = vi.fn();
  const consumeVerified = vi.fn();
  const sendEmailCode = vi.fn();
  const verificationsService = {
    confirmEmailCode,
    consumeVerified,
    sendEmailCode,
  } as unknown as VerificationsService;
  const sendMail = vi.fn();
  const mailSender = { send: sendMail } as unknown as MailSender;
  const twoFactorService = {
    useTrustedDevice: vi.fn(),
    loginMethod: vi.fn(),
    sendLoginVerification: vi.fn(),
    confirmLoginVerification: vi.fn(),
    trustDevice: vi.fn(),
    forgetDevices: vi.fn(),
  };
  const adminLoginHistories = {
    recordSuccess: vi.fn(),
    recordFailure: vi.fn(),
  };
  const adminActivityLogs = { findLatestStatusChange: vi.fn() };
  const service = new AuthService(
    prisma,
    jwtService,
    config,
    usersService,
    verificationsService,
    mailSender,
    twoFactorService as unknown as TwoFactorService,
    adminLoginHistories as unknown as AdminLoginHistoriesService,
    adminActivityLogs as unknown as AdminActivityLogsService,
  );

  let user: Record<string, unknown>;

  beforeAll(async () => {
    user = {
      id: 1,
      loginId: 'motuuser',
      email: 'user@motu.test',
      nickname: '모투테스터',
      role: 'USER',
      userStatus: 'ACTIVE',
      authVersion: 0,
      password: await hash('motuuser1!'),
    };
  });

  beforeEach(() => {
    vi.clearAllMocks();
    findByLoginId.mockResolvedValue(user);
    findById.mockResolvedValue(user);
    findByEmail.mockResolvedValue(user);
    refreshToken.updateMany.mockResolvedValue({ count: 1 });
    refreshToken.create.mockResolvedValue({ id: 20 });
    passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
    passwordResetToken.findFirst.mockResolvedValue(null);
    authTx.$queryRaw.mockResolvedValue([
      { userStatus: UserStatus.ACTIVE, authVersion: 0 },
    ]);
    authTx.user.updateMany.mockResolvedValue({ count: 1 });
  });

  describe('login', () => {
    it('비밀번호가 맞으면 토큰을 발급하고 실패 횟수를 초기화한다', async () => {
      const result = await service.login({
        loginId: 'motuuser',
        password: 'motuuser1!',
      });

      expect(recordLoginSuccess).toHaveBeenCalledWith(1);
      expect(signAsync).toHaveBeenCalledWith({
        sub: 1,
        role: 'USER',
        authVersion: 0,
        sid: expect.any(String),
      });
      expect(adminLoginHistories.recordFailure).not.toHaveBeenCalled();
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        accessToken: 'access-token',
        accessTokenExpiresIn: 900,
        user: { userId: 1, loginId: 'motuuser', role: 'USER' },
      });
      // Refresh 토큰은 원문이 아닌 해시로 저장한다.
      expect(refreshToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 1,
          tokenHash: sha256((result as LoginResDto).refreshToken),
        }),
      });
    });

    it('회원 로그인 응답에는 임시 비밀번호 상태를 넣지 않는다', async () => {
      const result = await service.login({
        loginId: 'motuuser',
        password: 'motuuser1!',
      });

      expect(result).not.toHaveProperty('passwordChangeRequired');
      expect(adminProfile.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      [
        '임시 비밀번호 상태',
        { name: '김관리', passwordChangeRequired: true },
        true,
      ],
      [
        '비밀번호를 바꾼 상태',
        { name: '김관리', passwordChangeRequired: false },
        false,
      ],
      ['관리자 정보가 없는 seed 관리자', null, false],
    ])(
      '관리자는 로그인 응답에 임시 비밀번호 상태를 알려준다 (%s)',
      async (_, profile, expected) => {
        findByLoginId.mockResolvedValue({ ...user, role: 'ADMIN' });
        adminProfile.findUnique.mockResolvedValue(profile);

        const result = await service.login({
          loginId: 'motuuser',
          password: 'motuuser1!',
        });

        expect(adminProfile.findUnique).toHaveBeenCalledWith({
          where: { userId: 1 },
          select: { name: true, passwordChangeRequired: true },
        });
        expect(result).toMatchObject({
          verificationRequired: false,
          passwordChangeRequired: expected,
        });
      },
    );

    it.each([
      [
        '생성 API로 만든 관리자는 관리자명',
        null,
        { name: '김관리', passwordChangeRequired: false },
        '김관리',
      ],
      ['관리자 정보가 없는 seed 관리자는 닉네임', '운영자', null, '운영자'],
      ['닉네임과 관리자 정보가 모두 없으면 아이디', null, null, 'motuuser'],
    ])(
      '관리자 로그인 응답의 표시 이름 (%s)',
      async (_, nickname, profile, expected) => {
        findByLoginId.mockResolvedValue({ ...user, role: 'ADMIN', nickname });
        adminProfile.findUnique.mockResolvedValue(profile);

        const result = await service.login({
          loginId: 'motuuser',
          password: 'motuuser1!',
        });

        expect(result).toMatchObject({ user: { nickname: expected } });
      },
    );

    it('비밀번호가 틀리면 실패 횟수를 details로 알려준다', async () => {
      recordLoginFailure.mockResolvedValue({ failCount: 2, locked: false });

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }),
      ).rejects.toMatchObject({
        status: 401,
        response: {
          code: 'AUTH_INVALID_CREDENTIALS',
          details: { failCount: 2, maxFailCount: 5 },
        },
      });
      expect(recordLoginSuccess).not.toHaveBeenCalled();
    });

    it('5회째 실패하면 계정 잠금으로 응답한다', async () => {
      recordLoginFailure.mockResolvedValue({ failCount: 5, locked: true });

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_LOCKED' } });
    });

    it('잠긴 계정은 비밀번호가 맞아도 로그인할 수 없다', async () => {
      findByLoginId.mockResolvedValue({ ...user, userStatus: 'LOCKED' });

      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_LOCKED' } });
      expect(recordLoginFailure).not.toHaveBeenCalled();
    });

    it('없는 아이디는 비밀번호 오류와 같은 에러로 응답한다', async () => {
      findByLoginId.mockResolvedValue(null);

      await expect(
        service.login({ loginId: 'nobody', password: 'x' }),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
      expect(adminLoginHistories.recordFailure).not.toHaveBeenCalled();
    });
  });

  describe('관리자 접속 이력', () => {
    const client = { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' };
    const admin = () => ({ ...user, role: 'ADMIN' });

    beforeEach(() => {
      adminProfile.findUnique.mockResolvedValue(null);
    });

    it('관리자 로그인에서 일반 회원의 시도를 차단하고 기기 확인이나 토큰 발급 전에 이력을 남긴다', async () => {
      await expect(
        service.login(
          {
            loginId: 'motuuser',
            password: 'motuuser1!',
            deviceId: '3f2b8c1e-6a4d-4e2f-9b7a-1c5d8e9f0a12',
          },
          client,
          true,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'AUTH_FORBIDDEN' },
      });

      expect(adminLoginHistories.recordFailure).toHaveBeenCalledExactlyOnceWith(
        1,
        'NOT_ADMIN',
        client,
      );
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
      expect(twoFactorService.useTrustedDevice).not.toHaveBeenCalled();
      expect(refreshToken.create).not.toHaveBeenCalled();
      expect(recordLoginSuccess).not.toHaveBeenCalled();
    });

    it('관리자 로그인에서도 비밀번호가 틀리면 역할을 노출하지 않는다', async () => {
      recordLoginFailure.mockResolvedValue({ failCount: 1, locked: false });

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }, client, true),
      ).rejects.toMatchObject({
        status: 401,
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });

      expect(adminLoginHistories.recordFailure).toHaveBeenCalledExactlyOnceWith(
        1,
        'INVALID_PASSWORD',
        client,
      );
    });

    it('관리자 로그인에 성공하면 성공 이력을 남긴다', async () => {
      findByLoginId.mockResolvedValue(admin());

      await service.login(
        { loginId: 'motuuser', password: 'motuuser1!' },
        client,
      );

      expect(adminLoginHistories.recordSuccess).toHaveBeenCalledWith(
        1,
        client,
        authTx,
      );
      expect(adminLoginHistories.recordFailure).not.toHaveBeenCalled();
    });

    it('세션 발급 직전 상태 확인에서 막히면 성공 이력을 남기지 않는다', async () => {
      findByLoginId.mockResolvedValue(admin());
      authTx.$queryRaw.mockResolvedValue([{ userStatus: UserStatus.BLOCKED }]);

      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }, client),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_BLOCKED' } });
      expect(refreshToken.create).not.toHaveBeenCalled();
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
    });

    it('관리자 자격 증명을 확인한 뒤 재설정이 먼저 완료되면 세션을 발급하지 않는다', async () => {
      findByLoginId.mockResolvedValue(admin());
      authTx.$queryRaw.mockResolvedValue([
        { userStatus: UserStatus.ACTIVE, authVersion: 1 },
      ]);

      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }, client),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
      expect(refreshToken.create).not.toHaveBeenCalled();
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
    });

    it('비밀번호 오류는 실패 횟수를 먼저 올린 뒤 이력을 남긴다', async () => {
      findByLoginId.mockResolvedValue(admin());
      recordLoginFailure.mockResolvedValue({ failCount: 1, locked: false });

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }, client),
      ).rejects.toBeInstanceOf(BusinessException);

      expect(recordLoginFailure.mock.invocationCallOrder[0]).toBeLessThan(
        adminLoginHistories.recordFailure.mock.invocationCallOrder[0],
      );
    });

    it('실패 이력 저장이 실패해도 잠금 처리와 원래 인증 오류는 그대로다', async () => {
      findByLoginId.mockResolvedValue(admin());
      recordLoginFailure.mockResolvedValue({ failCount: 5, locked: true });
      adminLoginHistories.recordFailure.mockRejectedValueOnce(
        new Error('db down'),
      );

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }, client),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'AUTH_ACCOUNT_LOCKED' },
      });
      expect(recordLoginFailure).toHaveBeenCalledWith(1);
    });

    it('정지 관리자의 실패 이력 저장이 실패해도 정지 응답을 준다', async () => {
      findByLoginId.mockResolvedValue({ ...admin(), userStatus: 'BLOCKED' });
      adminLoginHistories.recordFailure.mockRejectedValueOnce(
        new Error('db down'),
      );

      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }, client),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'AUTH_ACCOUNT_BLOCKED' },
      });
    });

    it('관리자 비밀번호가 틀리면 실패 이력을 남긴다', async () => {
      findByLoginId.mockResolvedValue(admin());
      recordLoginFailure.mockResolvedValue({ failCount: 1, locked: false });

      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }, client),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
      expect(adminLoginHistories.recordFailure).toHaveBeenCalledWith(
        1,
        'INVALID_PASSWORD',
        client,
      );
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
    });

    it.each([
      ['LOCKED', 'ACCOUNT_LOCKED', 'AUTH_ACCOUNT_LOCKED'],
      ['BLOCKED', 'ACCOUNT_BLOCKED', 'AUTH_ACCOUNT_BLOCKED'],
      ['WITHDRAWN', 'ACCOUNT_WITHDRAWN', 'AUTH_ADMIN_ACCOUNT_WITHDRAWN'],
    ])(
      '%s 관리자는 로그인을 막고 실패 사유를 남긴다',
      async (userStatus, reason, code) => {
        findByLoginId.mockResolvedValue({ ...admin(), userStatus });

        await expect(
          service.login(
            { loginId: 'motuuser', password: 'motuuser1!' },
            client,
          ),
        ).rejects.toMatchObject({ response: { code } });
        expect(adminLoginHistories.recordFailure).toHaveBeenCalledWith(
          1,
          reason,
          client,
        );
      },
    );

    describe('정지 관리자 안내', () => {
      const BLOCKED_DATE = new Date('2026-11-20T01:00:00.000Z');

      beforeEach(() => {
        findByLoginId.mockResolvedValue({
          ...admin(),
          userStatus: 'BLOCKED',
          loginFailCount: 0,
        });
        recordLoginFailure.mockResolvedValue({ failCount: 1, locked: false });
      });

      it('비밀번호가 맞으면 최근 정지 사유와 처리일을 준다', async () => {
        adminActivityLogs.findLatestStatusChange.mockResolvedValue({
          reason: '퇴사로 인한 계정 정지',
          createDate: BLOCKED_DATE,
        });

        await expect(
          service.login(
            { loginId: 'motuuser', password: 'motuuser1!' },
            client,
          ),
        ).rejects.toMatchObject({
          status: 403,
          response: {
            code: 'AUTH_ACCOUNT_BLOCKED',
            details: {
              reason: '퇴사로 인한 계정 정지',
              blockedDate: BLOCKED_DATE,
            },
          },
        });
        expect(adminActivityLogs.findLatestStatusChange).toHaveBeenCalledWith(
          'ADMIN',
          1,
          'ADMIN_STATUS_CHANGE',
          'BLOCKED',
        );
        expect(recordLoginFailure).not.toHaveBeenCalled();
      });

      it('정지 기록이 없으면 사유·처리일을 null로 준다', async () => {
        adminActivityLogs.findLatestStatusChange.mockResolvedValue(null);

        await expect(
          service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
        ).rejects.toMatchObject({
          response: {
            code: 'AUTH_ACCOUNT_BLOCKED',
            details: { reason: null, blockedDate: null },
          },
        });
      });

      it('비밀번호가 틀리면 사유 없이 정지 코드만 주고 실패 횟수를 센다', async () => {
        await expect(
          service.login({ loginId: 'motuuser', password: 'wrong' }),
        ).rejects.toMatchObject({
          response: { code: 'AUTH_ACCOUNT_BLOCKED', details: undefined },
        });
        expect(adminActivityLogs.findLatestStatusChange).not.toHaveBeenCalled();
        expect(recordLoginFailure).toHaveBeenCalledWith(1);
      });

      it('실패 횟수가 다 차면 맞는 비밀번호여도 사유를 주지 않는다', async () => {
        findByLoginId.mockResolvedValue({
          ...admin(),
          userStatus: 'BLOCKED',
          loginFailCount: 5,
        });

        await expect(
          service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
        ).rejects.toMatchObject({
          response: { code: 'AUTH_ACCOUNT_BLOCKED', details: undefined },
        });
        expect(adminActivityLogs.findLatestStatusChange).not.toHaveBeenCalled();
        expect(recordLoginFailure).not.toHaveBeenCalled();
      });

      it('정지 회원은 비밀번호가 맞아도 사유를 주지 않는다', async () => {
        findByLoginId.mockResolvedValue({ ...user, userStatus: 'BLOCKED' });

        await expect(
          service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
        ).rejects.toMatchObject({
          response: { code: 'AUTH_ACCOUNT_BLOCKED', details: undefined },
        });
        expect(adminActivityLogs.findLatestStatusChange).not.toHaveBeenCalled();
      });
    });

    it('탈퇴 관리자는 비밀번호와 관계없이 탈퇴 안내 코드를 받는다', async () => {
      findByLoginId.mockResolvedValue({ ...admin(), userStatus: 'WITHDRAWN' });

      for (const password of ['motuuser1!', 'wrong']) {
        await expect(
          service.login({ loginId: 'motuuser', password }),
        ).rejects.toMatchObject({
          status: 403,
          response: { code: 'AUTH_ADMIN_ACCOUNT_WITHDRAWN' },
        });
      }
      expect(recordLoginFailure).not.toHaveBeenCalled();
    });

    it('탈퇴 회원은 지금처럼 인증 오류다', async () => {
      findByLoginId.mockResolvedValue({ ...user, userStatus: 'WITHDRAWN' });

      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
      ).rejects.toMatchObject({ response: { code: 'AUTH_UNAUTHORIZED' } });
    });

    it('회원 로그인은 관리자 접속 이력에 남기지 않는다', async () => {
      recordLoginFailure.mockResolvedValue({ failCount: 1, locked: false });

      await service.login({ loginId: 'motuuser', password: 'motuuser1!' });
      await expect(
        service.login({ loginId: 'motuuser', password: 'wrong' }),
      ).rejects.toBeInstanceOf(BusinessException);
      findByLoginId.mockResolvedValue({ ...user, userStatus: 'BLOCKED' });
      await expect(
        service.login({ loginId: 'motuuser', password: 'motuuser1!' }),
      ).rejects.toBeInstanceOf(BusinessException);

      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();
      expect(adminLoginHistories.recordFailure).not.toHaveBeenCalled();
    });
  });

  describe('새 기기 확인', () => {
    const ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-chars';
    const realJwt = new JwtService({
      secret: ACCESS_SECRET,
      signOptions: { expiresIn: 900 },
    });
    const deviceService = new AuthService(
      prisma,
      realJwt,
      {
        get: (key: string) =>
          ({
            JWT_ACCESS_SECRET: ACCESS_SECRET,
            JWT_ACCESS_EXPIRES_IN: 900,
            JWT_REFRESH_EXPIRES_IN_DAYS: 14,
          })[key],
      } as unknown as ConfigService<never, true>,
      usersService,
      verificationsService,
      mailSender,
      twoFactorService as unknown as TwoFactorService,
      adminLoginHistories as unknown as AdminLoginHistoriesService,
      adminActivityLogs as unknown as AdminActivityLogsService,
    );
    const DEVICE_ID = '3f2b8c1e-6a4d-4e2f-9b7a-1c5d8e9f0a12';
    const login = () =>
      deviceService.login({
        loginId: 'motuuser',
        password: 'motuuser1!',
        deviceId: DEVICE_ID,
      });

    beforeEach(() => {
      twoFactorService.loginMethod.mockReturnValue({
        method: 'EMAIL',
        maskedTarget: 'us**@motu.test',
      });
    });

    it('신뢰한 기기면 바로 토큰을 발급한다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(true);

      const result = await login();

      expect(twoFactorService.useTrustedDevice).toHaveBeenCalledWith(
        1,
        sha256(DEVICE_ID),
      );
      expect(result).toMatchObject({ verificationRequired: false });
      expect(recordLoginSuccess).toHaveBeenCalledWith(1);
    });

    it('신뢰하지 않은 기기면 토큰 대신 로그인 토큰과 확인 수단을 내려준다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);

      const result = await login();

      expect(result).toMatchObject({
        verificationRequired: true,
        loginTokenExpiresIn: 600,
        method: 'EMAIL',
        maskedTarget: 'us**@motu.test',
      });
      expect(result).not.toHaveProperty('accessToken');
      // 로그인을 마치기 전에는 실패 횟수 초기화·Refresh 토큰 발급을 하지 않는다.
      expect(recordLoginSuccess).not.toHaveBeenCalled();
      expect(refreshToken.create).not.toHaveBeenCalled();
    });

    it('로그인 토큰은 Access 토큰으로 쓸 수 없다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };

      await expect(realJwt.verifyAsync(loginToken)).rejects.toThrow();
    });

    it('인증번호를 확인하면 기기를 신뢰하고 로그인을 마친다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };

      const result = await deviceService.confirmLoginVerification(
        loginToken,
        '123456',
        { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' },
      );

      expect(twoFactorService.confirmLoginVerification).toHaveBeenCalledWith(
        user,
        '123456',
      );
      expect(twoFactorService.trustDevice).toHaveBeenCalledWith(
        1,
        sha256(DEVICE_ID),
        'Mozilla/5.0',
        0,
      );
      expect(recordLoginSuccess).toHaveBeenCalledWith(1);
      expect(result).toMatchObject({
        verificationRequired: false,
        user: { userId: 1 },
      });
    });

    it('관리자는 새 기기 확인을 마칠 때 성공 이력을 남긴다', async () => {
      const admin = { ...user, role: 'ADMIN' };
      findByLoginId.mockResolvedValue(admin);
      findById.mockResolvedValue(admin);
      adminProfile.findUnique.mockResolvedValue(null);
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const client = { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' };
      const { loginToken } = (await deviceService.login(
        { loginId: 'motuuser', password: 'motuuser1!', deviceId: DEVICE_ID },
        client,
      )) as { loginToken: string };
      // 비밀번호 확인만으로는 로그인을 마친 것이 아니다.
      expect(adminLoginHistories.recordSuccess).not.toHaveBeenCalled();

      await deviceService.confirmLoginVerification(
        loginToken,
        '123456',
        client,
      );

      expect(adminLoginHistories.recordSuccess).toHaveBeenCalledWith(
        1,
        client,
        authTx,
      );
    });

    it('일반 회원의 로그인 토큰을 관리자 웹에서 확인하면 인증번호를 소비하지 않고 차단 이력을 남긴다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };
      const client = { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' };

      await expect(
        deviceService.confirmLoginVerification(
          loginToken,
          '123456',
          client,
          true,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'AUTH_FORBIDDEN' },
      });

      expect(adminLoginHistories.recordFailure).toHaveBeenCalledExactlyOnceWith(
        1,
        'NOT_ADMIN',
        client,
      );
      expect(twoFactorService.confirmLoginVerification).not.toHaveBeenCalled();
      expect(twoFactorService.trustDevice).not.toHaveBeenCalled();
      expect(refreshToken.create).not.toHaveBeenCalled();
    });

    it('인증번호가 틀리면 기기를 신뢰하지 않는다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };
      twoFactorService.confirmLoginVerification.mockRejectedValue(
        new BusinessException({
          code: 'VERIFICATION_CODE_MISMATCH',
          message: '',
          status: 400,
        }),
      );

      await expect(
        deviceService.confirmLoginVerification(loginToken, '000000'),
      ).rejects.toMatchObject({
        response: { code: 'VERIFICATION_CODE_MISMATCH' },
      });
      expect(twoFactorService.trustDevice).not.toHaveBeenCalled();
      expect(recordLoginSuccess).not.toHaveBeenCalled();
    });

    it('Access 토큰이나 잘못된 토큰은 로그인 토큰으로 받지 않는다', async () => {
      const accessToken = await realJwt.signAsync({ sub: 1, role: 'USER' });

      for (const token of [accessToken, 'not-a-token']) {
        await expect(
          deviceService.sendLoginVerification(token),
        ).rejects.toMatchObject({
          response: { code: 'AUTH_INVALID_LOGIN_TOKEN' },
        });
      }
    });

    it('확인 도중 계정이 잠기면 로그인할 수 없다', async () => {
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };
      findById.mockResolvedValue({ ...user, userStatus: 'LOCKED' });

      await expect(
        deviceService.sendLoginVerification(loginToken),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_LOCKED' } });
    });

    it('관리자 비밀번호 재설정 전에 받은 새 기기 확인 토큰은 로그인에 사용할 수 없다', async () => {
      const admin = { ...user, role: 'ADMIN', authVersion: 2 };
      findByLoginId.mockResolvedValue(admin);
      twoFactorService.useTrustedDevice.mockResolvedValue(false);
      const { loginToken } = (await login()) as { loginToken: string };
      findById.mockResolvedValue({ ...admin, authVersion: 3 });

      await expect(
        deviceService.confirmLoginVerification(loginToken, '123456'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_LOGIN_TOKEN' },
      });
      expect(twoFactorService.confirmLoginVerification).not.toHaveBeenCalled();
      expect(twoFactorService.trustDevice).not.toHaveBeenCalled();
      expect(refreshToken.create).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    const saved = (overrides: Record<string, unknown> = {}) => ({
      id: 10,
      userId: 1,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      ...overrides,
    });

    it('사용한 Refresh 토큰을 폐기하고 새 토큰을 발급한다', async () => {
      refreshToken.findUnique.mockResolvedValue(saved());

      const result = await service.refresh('old-token');

      expect(refreshToken.findUnique).toHaveBeenCalledWith({
        where: { tokenHash: sha256('old-token') },
      });
      expect(refreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          id: 10,
          userId: 1,
          revokedAt: null,
          expiresAt: { gt: expect.any(Date) },
        },
        data: { revokedAt: expect.any(Date) },
      });
      expect(result.refreshToken).not.toBe('old-token');
      expect(pushInstallation.updateMany).toHaveBeenCalledWith({
        where: { refreshTokenId: 10, userId: 1 },
        data: { refreshTokenId: 20 },
      });
    });

    it('이미 폐기된 토큰을 다시 쓰면 그 사용자의 세션을 모두 끊는다', async () => {
      refreshToken.findUnique.mockResolvedValue(
        saved({ revokedAt: new Date() }),
      );

      await expect(service.refresh('reused')).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_REFRESH_TOKEN' },
      });
      expect(refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(refreshToken.create).not.toHaveBeenCalled();
    });

    it('만료된 토큰은 거부한다', async () => {
      refreshToken.findUnique.mockResolvedValue(
        saved({ expiresAt: new Date(Date.now() - 1) }),
      );

      await expect(service.refresh('expired')).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_REFRESH_TOKEN' },
      });
    });

    it('동시에 같은 토큰으로 재발급하면 한 요청만 성공한다', async () => {
      refreshToken.findUnique.mockResolvedValue(saved());
      refreshToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.refresh('raced')).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_REFRESH_TOKEN' },
      });
      expect(refreshToken.create).not.toHaveBeenCalled();
    });

    it('잠긴 계정은 재발급할 수 없다', async () => {
      refreshToken.findUnique.mockResolvedValue(saved());
      findById.mockResolvedValue({ ...user, userStatus: 'LOCKED' });

      await expect(service.refresh('token')).rejects.toMatchObject({
        response: { code: 'AUTH_ACCOUNT_LOCKED' },
      });
    });
  });

  describe('assertUserActive', () => {
    it('정상 회원이면 통과한다', async () => {
      await expect(service.assertUserActive(1)).resolves.toBeUndefined();
      expect(findById).toHaveBeenCalledWith(1);
    });

    it('관리자 비밀번호 재설정 전후에 발급된 토큰을 인증 버전으로 구분한다', async () => {
      findById.mockResolvedValue({ ...user, role: 'ADMIN', authVersion: 2 });

      await expect(service.assertUserActive(1)).rejects.toMatchObject({
        response: { code: 'AUTH_TOKEN_EXPIRED' },
      });
      await expect(service.assertUserActive(1, 1)).rejects.toMatchObject({
        response: { code: 'AUTH_TOKEN_EXPIRED' },
      });
      await expect(service.assertUserActive(1, 2)).resolves.toBeUndefined();
    });

    it.each([
      ['잠긴 회원', 'LOCKED', 'AUTH_ACCOUNT_LOCKED'],
      ['정지된 회원', 'BLOCKED', 'AUTH_ACCOUNT_BLOCKED'],
    ])('%s이면 막는다', async (_name, userStatus, code) => {
      findById.mockResolvedValue({ ...user, userStatus });

      await expect(service.assertUserActive(1)).rejects.toMatchObject({
        response: { code },
      });
    });

    it('회원이 없으면 로그인이 필요하다고 막는다', async () => {
      findById.mockResolvedValue(null);

      await expect(service.assertUserActive(1)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAUTHORIZED' },
      });
    });
  });

  describe('findLoginId', () => {
    it('인증번호를 확인하고 결과를 사용 처리한 뒤 가린 아이디를 내려준다', async () => {
      const result = await service.findLoginId('user@motu.test', '123456');

      expect(confirmEmailCode).toHaveBeenCalledWith(
        'FIND_LOGIN_ID',
        'user@motu.test',
        '123456',
      );
      expect(consumeVerified).toHaveBeenCalledWith(
        prisma,
        'EMAIL',
        'FIND_LOGIN_ID',
        'user@motu.test',
      );
      expect(result).toEqual({ maskedLoginId: 'mot***er' });
    });

    it('가입되지 않은 이메일로는 인증번호를 보내지 않는다', async () => {
      findByEmail.mockResolvedValue(null);

      await expect(
        service.sendFindLoginIdCode('none@motu.test'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_EMAIL_NOT_REGISTERED' },
      });
      expect(sendEmailCode).not.toHaveBeenCalled();
    });
  });

  describe('maskLoginId', () => {
    it.each([
      ['minhyuk01', 'min***01'],
      ['motuuser', 'mot***er'],
      ['motu01', 'mo***'],
      ['abcde', 'ab***'],
    ])('%s → %s', (loginId, masked) => {
      expect(maskLoginId(loginId)).toBe(masked);
    });
  });

  describe('requestPasswordReset', () => {
    it('정보가 맞으면 이전 링크를 무효화하고 새 링크를 메일로 보낸다', async () => {
      await service.requestPasswordReset('motuuser', 'user@motu.test');

      expect(passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 1, usedAt: null },
        data: { usedAt: expect.any(Date) },
      });
      const { text } = sendMail.mock.calls[0][0] as { text: string };
      const token = /token=([\w-]+)/.exec(text)?.[1];
      expect(token).toBeDefined();
      expect(passwordResetToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 1, tokenHash: sha256(token!) }),
      });
    });

    it('링크는 10분 동안 유효하다 (USR-AUTH-07)', async () => {
      const before = Date.now();

      await service.requestPasswordReset('motuuser', 'user@motu.test');

      const { text } = sendMail.mock.calls[0][0] as { text: string };
      expect(text).toContain('10분');
      const { data } = passwordResetToken.create.mock.calls[0][0] as {
        data: { expiresAt: Date };
      };
      const ttl = data.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThan(9 * 60_000);
      expect(ttl).toBeLessThanOrEqual(10 * 60_000 + 1_000);
    });

    it.each([
      ['이메일이 다르면', { email: 'other@motu.test' }],
      ['잠긴 계정이면', { userStatus: 'LOCKED' }],
      ['관리자 계정이면', { role: 'ADMIN' }],
    ])('%s 에러 없이 메일을 보내지 않는다', async (_case, overrides) => {
      findByLoginId.mockResolvedValue({ ...user, ...overrides });

      await expect(
        service.requestPasswordReset('motuuser', 'user@motu.test'),
      ).resolves.toBeUndefined();
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('메일 발송에 실패해도 가입 여부가 드러나지 않도록 같은 응답을 준다', async () => {
      sendMail.mockRejectedValueOnce(
        new BusinessException(MailErrors.SEND_FAILED),
      );

      await expect(
        service.requestPasswordReset('motuuser', 'user@motu.test'),
      ).resolves.toBeUndefined();
    });

    it('1분 안에 다시 요청하면 메일을 보내지 않는다', async () => {
      passwordResetToken.findFirst.mockResolvedValue({
        createDate: new Date(Date.now() - 10_000),
      });

      await service.requestPasswordReset('motuuser', 'user@motu.test');

      expect(sendMail).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    const savedToken = (overrides: Record<string, unknown> = {}) => ({
      id: 20,
      userId: 1,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      ...overrides,
    });

    it('비밀번호를 바꾸고 모든 세션을 끊는다', async () => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await service.resetPassword('reset-token', 'motunew1!');

      expect(passwordResetToken.findUnique).toHaveBeenCalledWith({
        where: { tokenHash: sha256('reset-token') },
      });
      expect(changePassword).toHaveBeenCalledWith(1, 'motunew1!');
      expect(refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      // 신뢰 기기도 모두 지워 새 기기 확인을 다시 받게 한다.
      expect(twoFactorService.forgetDevices).toHaveBeenCalledWith(1);
    });

    it.each([
      ['사용한 링크', { usedAt: new Date() }],
      ['만료된 링크', { expiresAt: new Date(Date.now() - 1) }],
    ])('%s는 거부한다', async (_case, overrides) => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken(overrides));

      await expect(
        service.resetPassword('reset-token', 'motunew1!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      expect(changePassword).not.toHaveBeenCalled();
    });

    it('현재 비밀번호와 같으면 거부하고 링크는 다시 쓸 수 있게 둔다', async () => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await expect(
        service.resetPassword('reset-token', 'motuuser1!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_SAME_AS_CURRENT_PASSWORD' },
      });
      expect(passwordResetToken.updateMany).not.toHaveBeenCalled();
      expect(changePassword).not.toHaveBeenCalled();
    });

    it('같은 링크로 동시에 요청하면 한 번만 처리한다', async () => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken());
      passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resetPassword('reset-token', 'motunew1!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      expect(changePassword).not.toHaveBeenCalled();
    });
  });

  describe('관리자 비밀번호 재설정', () => {
    const admin = () => ({ ...user, role: 'ADMIN', email: 'admin@motu.test' });
    const savedToken = () => ({
      id: 30,
      userId: 1,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });

    it('정상 관리자 이메일이면 관리자 웹 링크(10분)를 보낸다', async () => {
      findByEmail.mockResolvedValue(admin());
      const before = Date.now();

      await service.requestAdminPasswordReset('admin@motu.test');

      expect(findByEmail).toHaveBeenCalledWith('admin@motu.test');
      const { to, text } = sendMail.mock.calls[0][0] as {
        to: string;
        text: string;
      };
      expect(to).toBe('admin@motu.test');
      expect(text).toContain(
        'http://localhost:5173/admin/password-reset?token=',
      );
      expect(text).toContain('10분');
      const { data } = passwordResetToken.create.mock.calls[0][0] as {
        data: { expiresAt: Date };
      };
      const ttl = data.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThan(9 * 60_000);
      expect(ttl).toBeLessThanOrEqual(10 * 60_000 + 1_000);
    });

    it.each([
      [
        '등록되지 않은 이메일',
        () => null,
        404,
        'AUTH_ADMIN_EMAIL_NOT_REGISTERED',
      ],
      [
        '회원 이메일',
        () => ({ ...user }),
        404,
        'AUTH_ADMIN_EMAIL_NOT_REGISTERED',
      ],
      [
        '탈퇴한 관리자',
        () => ({ ...admin(), userStatus: 'WITHDRAWN' }),
        404,
        'AUTH_ADMIN_EMAIL_NOT_REGISTERED',
      ],
      [
        '정지된 관리자',
        () => ({ ...admin(), userStatus: 'BLOCKED' }),
        403,
        'AUTH_ACCOUNT_BLOCKED',
      ],
      [
        '잠긴 관리자',
        () => ({ ...admin(), userStatus: 'LOCKED' }),
        403,
        'AUTH_ACCOUNT_LOCKED',
      ],
    ])(
      '%s은 메일을 보내지 않고 에러로 알려준다',
      async (_case, found, status, code) => {
        findByEmail.mockResolvedValue(found());

        await expect(
          service.requestAdminPasswordReset('admin@motu.test'),
        ).rejects.toMatchObject({ status, response: { code } });
        expect(sendMail).not.toHaveBeenCalled();
        expect(passwordResetToken.create).not.toHaveBeenCalled();
      },
    );

    it('1분 안의 재요청과 메일 발송 실패는 성공 응답이다', async () => {
      findByEmail.mockResolvedValue(admin());
      passwordResetToken.findFirst.mockResolvedValueOnce({
        createDate: new Date(Date.now() - 10_000),
      });
      await expect(
        service.requestAdminPasswordReset('admin@motu.test'),
      ).resolves.toBeUndefined();
      expect(sendMail).not.toHaveBeenCalled();

      sendMail.mockRejectedValueOnce(
        new BusinessException(MailErrors.SEND_FAILED),
      );
      await expect(
        service.requestAdminPasswordReset('admin@motu.test'),
      ).resolves.toBeUndefined();
    });

    it('새 비밀번호 설정과 세션 무효화를 한 트랜잭션에서 처리한다', async () => {
      findById.mockResolvedValue(admin());
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await service.resetAdminPassword('reset-token', 'motuadmin9!');

      expect(authTx.user.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          role: 'ADMIN',
          userStatus: 'ACTIVE',
          password: expect.any(String),
          authVersion: 0,
        },
        data: {
          password: expect.stringMatching(/^\$argon2/),
          authVersion: { increment: 1 },
        },
      });
      expect(passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { id: 30, usedAt: null, expiresAt: { gt: expect.any(Date) } },
        data: { usedAt: expect.any(Date) },
      });
      expect(adminProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 1, passwordChangeRequired: true },
        data: { passwordChangeRequired: false },
      });
      expect(refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(twoFactorService.forgetDevices).toHaveBeenCalledWith(1, authTx);
    });

    it('이미 사용한 링크는 관리자 세션을 만료시키지 않는다', async () => {
      findById.mockResolvedValue(admin());
      passwordResetToken.findUnique.mockResolvedValue(savedToken());
      passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resetAdminPassword('reset-token', 'motuadmin9!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      expect(refreshToken.updateMany).not.toHaveBeenCalled();
      expect(twoFactorService.forgetDevices).not.toHaveBeenCalled();
    });

    it('정지된 관리자는 링크가 있어도 재설정할 수 없다', async () => {
      findById.mockResolvedValue({ ...admin(), userStatus: 'BLOCKED' });
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await expect(
        service.resetAdminPassword('reset-token', 'motuadmin9!'),
      ).rejects.toMatchObject({ response: { code: 'AUTH_ACCOUNT_BLOCKED' } });
      expect(authTx.user.updateMany).not.toHaveBeenCalled();
    });

    it('회원 링크는 관리자 API에서 쓸 수 없다', async () => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await expect(
        service.verifyAdminPasswordResetToken('reset-token'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      await expect(
        service.resetAdminPassword('reset-token', 'motuadmin9!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      expect(changePassword).not.toHaveBeenCalled();
    });

    it('관리자 링크는 회원 API에서 쓸 수 없다', async () => {
      findById.mockResolvedValue(admin());
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await expect(
        service.verifyPasswordResetToken('reset-token'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      await expect(
        service.resetPassword('reset-token', 'motunew1!'),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN' },
      });
      expect(changePassword).not.toHaveBeenCalled();
    });

    it('회원 재설정은 임시 비밀번호 상태를 건드리지 않는다', async () => {
      passwordResetToken.findUnique.mockResolvedValue(savedToken());

      await service.resetPassword('reset-token', 'motunew1!');

      expect(adminProfile.updateMany).not.toHaveBeenCalled();
    });
  });
});
