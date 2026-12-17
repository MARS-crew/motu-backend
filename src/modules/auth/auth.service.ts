import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { hash, verify } from 'argon2';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { adminDisplayName } from '../../common/utils/admin-display-name.js';
import { ClientInfo } from '../../common/utils/client-info.js';
import { EnvironmentVariables } from '../../config/env.validation.js';
import { MailSender } from '../../common/mail/mail-sender.js';
import { MailErrors } from '../../common/mail/mail.errors.js';
import {
  AdminActivityAction,
  AdminActivityTarget,
  AdminLoginFailureReason,
  Prisma,
  Role,
  User,
  UserStatus,
  VerificationChannel,
  VerificationPurpose,
} from '../../generated/prisma/client.js';
import { AdminActivityLogsService } from '../admin-activity-logs/admin-activity-logs.service.js';
import { AdminLoginHistoriesService } from '../admin-login-histories/admin-login-histories.service.js';
import {
  hashDeviceId,
  SentLoginVerification,
  TwoFactorService,
} from '../two-factor/two-factor.service.js';
import { MAX_LOGIN_FAIL_COUNT } from '../users/users.constants.js';
import { UsersService } from '../users/users.service.js';
import { VerificationsService } from '../verifications/verifications.service.js';
import { AuthErrors } from './auth.errors.js';
import { passwordResetOpenPage } from './password-reset-open-page.js';
import {
  ADMIN_PASSWORD_RESET_TTL_MS,
  LOGIN_TOKEN_TTL,
  PASSWORD_RESET_COOLDOWN_MS,
  PASSWORD_RESET_TTL_MS,
  REFRESH_TOKEN_BYTES,
} from './auth.constants.js';
import { LoginReqDto } from './dto/req/login-req.dto.js';
import { FindLoginIdResDto } from './dto/res/find-login-id-res.dto.js';
import { LoginResDto } from './dto/res/login-res.dto.js';
import { LoginVerificationRequiredResDto } from './dto/res/login-verification-required-res.dto.js';
import { RefreshTokenResDto } from './dto/res/refresh-token-res.dto.js';
import { SendLoginIdVerificationResDto } from './dto/res/send-login-id-verification-res.dto.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOGIN_TOKEN_PURPOSE = 'LOGIN_VERIFICATION';

/** 로그인할 수 없는 계정 상태별 관리자 접속 이력 실패 사유 */
const STATUS_FAILURE_REASONS: Partial<
  Record<UserStatus, AdminLoginFailureReason>
> = {
  [UserStatus.LOCKED]: AdminLoginFailureReason.ACCOUNT_LOCKED,
  [UserStatus.BLOCKED]: AdminLoginFailureReason.ACCOUNT_BLOCKED,
  [UserStatus.WITHDRAWN]: AdminLoginFailureReason.ACCOUNT_WITHDRAWN,
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly usersService: UsersService,
    private readonly verificationsService: VerificationsService,
    private readonly mailSender: MailSender,
    private readonly twoFactorService: TwoFactorService,
    private readonly adminLoginHistories: AdminLoginHistoriesService,
    private readonly adminActivityLogs: AdminActivityLogsService,
  ) {}

  /**
   * 비밀번호가 맞아도 신뢰하지 않은 기기(deviceId)면 토큰 대신 새 기기 확인용 로그인 토큰을 내려준다.
   * 실패 횟수 초기화와 최근 접속일 갱신은 로그인을 마칠 때 한다.
   * 관리자 계정의 시도와 관리자 로그인에서 차단된 일반 회원의 시도를 관리자 접속 이력에 남긴다.
   */
  async login(
    dto: LoginReqDto,
    client: ClientInfo = {},
    adminOnly = false,
  ): Promise<LoginResDto | LoginVerificationRequiredResDto> {
    const user = await this.usersService.findByLoginId(dto.loginId);
    if (!user) {
      throw new BusinessException(AuthErrors.INVALID_CREDENTIALS);
    }
    const tracksAdminLogin = adminOnly || user.role === Role.ADMIN;
    const blockedReason = STATUS_FAILURE_REASONS[user.userStatus];
    if (tracksAdminLogin && blockedReason) {
      await this.recordAdminLoginFailure(user.id, blockedReason, client);
    }
    // 정지 관리자는 비밀번호가 맞을 때만 정지 사유·처리일을 알려 준다. 아이디만으로는 사유를 볼 수 없다.
    // 응답 차이로 비밀번호를 계속 맞혀 볼 수 없도록 틀리면 실패 횟수를 세고(상태는 정지 그대로),
    // 최대 횟수가 차면 비밀번호를 확인하지 않는다. 정상으로 되돌리면 횟수가 초기화된다.
    if (
      user.role === Role.ADMIN &&
      user.userStatus === UserStatus.BLOCKED &&
      user.loginFailCount < MAX_LOGIN_FAIL_COUNT
    ) {
      if (await verify(user.password, dto.password)) {
        throw new BusinessException(
          AuthErrors.ACCOUNT_BLOCKED,
          undefined,
          await this.adminBlockDetails(user.id),
        );
      }
      await this.usersService.recordLoginFailure(user.id);
    }
    // 탈퇴한 관리자는 정지·잠금처럼 상태 안내를 보여 준다 (ADM-AUTH-01-E01).
    if (user.role === Role.ADMIN && user.userStatus === UserStatus.WITHDRAWN) {
      throw new BusinessException(AuthErrors.ADMIN_ACCOUNT_WITHDRAWN);
    }
    this.assertLoginAllowed(user);

    if (!(await verify(user.password, dto.password))) {
      // 실패 횟수·잠금 처리를 먼저 끝낸 뒤 접속 이력을 남긴다.
      const { failCount, locked } = await this.usersService.recordLoginFailure(
        user.id,
      );
      if (tracksAdminLogin) {
        await this.recordAdminLoginFailure(
          user.id,
          AdminLoginFailureReason.INVALID_PASSWORD,
          client,
        );
      }
      if (locked) {
        throw new BusinessException(AuthErrors.ACCOUNT_LOCKED);
      }
      throw new BusinessException(AuthErrors.INVALID_CREDENTIALS, undefined, {
        failCount,
        maxFailCount: MAX_LOGIN_FAIL_COUNT,
      });
    }

    await this.assertAdminLoginRole(user, adminOnly, client);

    if (dto.deviceId) {
      const deviceIdHash = hashDeviceId(dto.deviceId);
      if (
        !(await this.twoFactorService.useTrustedDevice(user.id, deviceIdHash))
      ) {
        return {
          verificationRequired: true,
          loginToken: await this.signLoginToken(user, deviceIdHash),
          loginTokenExpiresIn: LOGIN_TOKEN_TTL,
          ...this.twoFactorService.loginMethod(user),
        };
      }
    }

    return this.completeLogin(user, client);
  }

  /** 새 기기 확인 인증번호를 보낸다. 2차 보안 설정 계정은 SMS, 미설정 계정은 가입 이메일이다. */
  async sendLoginVerification(
    loginToken: string,
  ): Promise<SentLoginVerification> {
    const { user } = await this.verifyLoginToken(loginToken);
    return this.twoFactorService.sendLoginVerification(user);
  }

  /** 인증번호가 맞으면 기기를 30일 동안 신뢰하고 로그인을 마친다. */
  async confirmLoginVerification(
    loginToken: string,
    code: string,
    client: ClientInfo = {},
    adminOnly = false,
  ): Promise<LoginResDto> {
    const { user, deviceIdHash } = await this.verifyLoginToken(loginToken);
    await this.assertAdminLoginRole(user, adminOnly, client);
    await this.twoFactorService.confirmLoginVerification(user, code);
    await this.twoFactorService.trustDevice(
      user.id,
      deviceIdHash,
      client.userAgent,
      user.authVersion,
    );
    return this.completeLogin(user, client);
  }

  private async assertAdminLoginRole(
    user: Pick<User, 'id' | 'role'>,
    adminOnly: boolean,
    client: ClientInfo,
  ): Promise<void> {
    if (!adminOnly || user.role === Role.ADMIN) return;
    await this.recordAdminLoginFailure(
      user.id,
      AdminLoginFailureReason.NOT_ADMIN,
      client,
    );
    throw new BusinessException(AuthErrors.FORBIDDEN);
  }

  private async completeLogin(
    user: User,
    client: ClientInfo,
  ): Promise<LoginResDto> {
    await this.usersService.recordLoginSuccess(user.id);
    // 관리자 성공 이력은 세션 저장과 같은 트랜잭션에 남겨, 토큰 발급이 실패하면 함께 취소한다.
    const { accessToken, accessTokenExpiresIn, refreshToken } =
      await this.issueTokens(
        user,
        user.role === Role.ADMIN
          ? (tx) => this.adminLoginHistories.recordSuccess(user.id, client, tx)
          : undefined,
      );
    const adminProfile =
      user.role === Role.ADMIN ? await this.findAdminProfile(user.id) : null;

    return {
      verificationRequired: false,
      accessToken,
      accessTokenExpiresIn,
      refreshToken,
      ...(user.role === Role.ADMIN && {
        passwordChangeRequired: adminProfile?.passwordChangeRequired ?? false,
      }),
      user: {
        userId: user.id,
        loginId: user.loginId,
        nickname:
          user.role === Role.ADMIN
            ? adminDisplayName({ ...user, adminProfile })
            : (user.nickname ?? user.loginId),
        role: user.role,
      },
    };
  }

  /**
   * 관리자 로그인 실패 이력을 남긴다. 이력 저장에 실패해도 원래 인증 오류 응답이 바뀌지 않도록 로그만 남긴다.
   */
  private async recordAdminLoginFailure(
    userId: number,
    reason: AdminLoginFailureReason,
    client: ClientInfo,
  ): Promise<void> {
    try {
      await this.adminLoginHistories.recordFailure(userId, reason, client);
    } catch (error) {
      this.logger.error(
        `관리자 접속 이력 저장 실패: userId=${userId}, reason=${reason}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** 관리자명과 임시 비밀번호 상태. 관리자 정보가 없는 계정(seed 관리자)은 null이다. */
  private findAdminProfile(
    userId: number,
  ): Promise<{ name: string; passwordChangeRequired: boolean } | null> {
    return this.prisma.adminProfile.findUnique({
      where: { userId },
      select: { name: true, passwordChangeRequired: true },
    });
  }

  /**
   * Refresh 토큰으로 새 토큰을 발급한다. 사용한 Refresh 토큰은 폐기한다.
   */
  async refresh(refreshToken: string): Promise<RefreshTokenResDto> {
    const saved = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hashToken(refreshToken) },
    });
    if (!saved || saved.expiresAt.getTime() <= Date.now()) {
      throw new BusinessException(AuthErrors.INVALID_REFRESH_TOKEN);
    }
    if (saved.revokedAt) {
      // 이미 폐기된 토큰이 다시 쓰였다면 탈취 가능성이 있으므로 그 사용자의 세션을 모두 끊는다.
      await this.revokeAllSessions(saved.userId);
      throw new BusinessException(AuthErrors.INVALID_REFRESH_TOKEN);
    }

    const user = await this.usersService.findById(saved.userId);
    if (!user) {
      throw new BusinessException(AuthErrors.INVALID_REFRESH_TOKEN);
    }
    this.assertLoginAllowed(user);

    // 세션 교체와 기기 연결 이동을 같은 트랜잭션으로 처리한다.
    return this.issueTokens(user, undefined, saved.id, saved.sessionId);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** 비밀번호 변경 등으로 모든 기기에서 로그아웃시킬 때 쓴다. */
  async revokeAllSessions(
    userId: number,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async sendFindLoginIdCode(
    email: string,
  ): Promise<SendLoginIdVerificationResDto> {
    await this.findLoginIdUser(email);

    return this.verificationsService.sendEmailCode(
      VerificationPurpose.FIND_LOGIN_ID,
      email,
    );
  }

  /** 인증번호가 맞으면 마스킹한 아이디를 알려준다. 인증 결과는 한 번만 쓸 수 있다. */
  async findLoginId(email: string, code: string): Promise<FindLoginIdResDto> {
    await this.findLoginIdUser(email);

    await this.verificationsService.confirmEmailCode(
      VerificationPurpose.FIND_LOGIN_ID,
      email,
      code,
    );
    await this.verificationsService.consumeVerified(
      this.prisma,
      VerificationChannel.EMAIL,
      VerificationPurpose.FIND_LOGIN_ID,
      email,
    );

    const user = await this.findLoginIdUser(email);
    return { maskedLoginId: maskLoginId(user.loginId) };
  }

  /** 탈퇴 회원은 아이디 찾기에서 일치하는 계정이 없는 것으로 처리한다. */
  private async findLoginIdUser(email: string): Promise<User> {
    const user = await this.usersService.findByEmail(email);

    if (!user || user.userStatus === UserStatus.WITHDRAWN) {
      throw new BusinessException(AuthErrors.EMAIL_NOT_REGISTERED);
    }

    return user;
  }

  /**
   * 아이디·이메일이 맞는 정상 회원이면 재설정 링크(앱으로 이동)를 메일로 보낸다.
   * 가입 여부를 노출하지 않도록 조건이 맞지 않아도 에러 없이 끝낸다. 관리자 계정은 관리자 재설정을 쓴다.
   */
  async requestPasswordReset(loginId: string, email: string): Promise<void> {
    const user = await this.usersService.findByLoginId(loginId);
    if (
      !user ||
      user.role !== Role.USER ||
      user.email !== email ||
      user.userStatus !== UserStatus.ACTIVE
    ) {
      return;
    }

    await this.sendPasswordResetLink(user, email, {
      baseUrl: this.config.get('PASSWORD_RESET_URL', { infer: true }),
      ttlMs: PASSWORD_RESET_TTL_MS,
    });
  }

  /**
   * 등록 이메일이 정상 관리자 계정이면 관리자 웹 재설정 링크(10분)를 메일로 보낸다 (ADM-AUTH-02).
   * 화면설계서대로 관리자 이메일이 아니면 404, 잠금·정지 관리자는 로그인과 같은 403으로 알려준다.
   */
  async requestAdminPasswordReset(email: string): Promise<void> {
    const user = await this.usersService.findByEmail(email);
    if (
      !user ||
      user.role !== Role.ADMIN ||
      user.userStatus === UserStatus.WITHDRAWN
    ) {
      throw new BusinessException(AuthErrors.ADMIN_EMAIL_NOT_REGISTERED);
    }
    this.assertLoginAllowed(user);

    await this.sendPasswordResetLink(user, email, {
      baseUrl: this.config.get('ADMIN_PASSWORD_RESET_URL', { infer: true }),
      ttlMs: ADMIN_PASSWORD_RESET_TTL_MS,
    });
  }

  /** 일회용 재설정 토큰을 만들고 링크를 메일로 보낸다. 같은 계정은 1분에 한 번만 보낸다. */
  private async sendPasswordResetLink(
    user: User,
    email: string,
    link: { baseUrl: string; ttlMs: number },
  ): Promise<void> {
    const latest = await this.prisma.passwordResetToken.findFirst({
      where: { userId: user.id },
      orderBy: { createDate: 'desc' },
    });
    const now = new Date();
    if (
      latest &&
      now.getTime() - latest.createDate.getTime() < PASSWORD_RESET_COOLDOWN_MS
    ) {
      return;
    }

    const token = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    await this.prisma.$transaction([
      // 새 링크를 보내면 이전 링크는 쓸 수 없다.
      this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      }),
      this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: this.hashToken(token),
          expiresAt: new Date(now.getTime() + link.ttlMs),
          createDate: now,
        },
      }),
    ]);

    const url = new URL(link.baseUrl);
    url.searchParams.set('token', token);
    const minutes = link.ttlMs / 60_000;
    try {
      await this.mailSender.send({
        to: email,
        subject: '[MOTU] 비밀번호 재설정 안내',
        text: `아래 링크에서 새 비밀번호를 설정해 주세요. 링크는 ${minutes}분 동안 한 번만 사용할 수 있습니다.\n${url.toString()}`,
      });
    } catch (error) {
      // 회원은 발송 실패를 알리면 정보가 맞는 계정이라는 사실이 드러나므로 다른 경우와 같은 응답을 준다.
      // 관리자도 실패 직전에 새 링크를 만들어 1분 재요청 제한이 걸리므로 같은 응답을 주고 로그만 남긴다.
      if (
        error instanceof BusinessException &&
        error.error === MailErrors.SEND_FAILED
      ) {
        this.logger.warn(`비밀번호 재설정 메일 발송 실패: userId=${user.id}`);
        return;
      }
      throw error;
    }
  }

  /** 재설정 메일 링크를 열었을 때 앱 딥링크(PASSWORD_RESET_APP_URL)로 넘겨주는 페이지 */
  passwordResetOpenPage(token: unknown): { status: number; html: string } {
    return passwordResetOpenPage(
      this.config.get('PASSWORD_RESET_APP_URL', { infer: true }),
      token,
    );
  }

  /** 재설정 링크를 열었을 때 사용할 수 있는 링크인지 확인한다. */
  async verifyPasswordResetToken(token: string): Promise<void> {
    await this.findUsableResetToken(token, Role.USER);
  }

  /** 관리자 재설정 링크를 열었을 때 사용할 수 있는 링크인지 확인한다. */
  async verifyAdminPasswordResetToken(token: string): Promise<void> {
    await this.findUsableResetToken(token, Role.ADMIN);
  }

  /**
   * 비밀번호를 바꾸고 모든 기기에서 로그아웃시킨다.
   * 현재 비밀번호와 같으면 거부하며, 이때 링크는 사용 처리하지 않아 다시 시도할 수 있다.
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    await this.applyPasswordReset(token, newPassword, Role.USER);
  }

  /**
   * 관리자 비밀번호를 바꾸고 모든 로그인 세션을 만료한다 (ADM-AUTH-02-01).
   * 본인이 정한 비밀번호이므로 임시 비밀번호 상태도 푼다. 정지·탈퇴 상태는 해제하지 않는다.
   */
  async resetAdminPassword(token: string, newPassword: string): Promise<void> {
    await this.applyPasswordReset(token, newPassword, Role.ADMIN);
  }

  private async applyPasswordReset(
    token: string,
    newPassword: string,
    role: Role,
  ): Promise<void> {
    const { saved, user } = await this.findUsableResetToken(token, role);
    this.assertLoginAllowed(user);
    if (await verify(user.password, newPassword)) {
      throw new BusinessException(AuthErrors.SAME_AS_CURRENT_PASSWORD);
    }

    if (role === Role.ADMIN) {
      await this.applyAdminPasswordReset(user, saved.id, newPassword);
      return;
    }

    await this.consumePasswordResetToken(saved.id);
    await this.usersService.changePassword(user.id, newPassword);
    await this.revokeAllSessions(user.id);
    // 비밀번호를 바꾸면 모든 기기에서 다시 새 기기 확인을 받는다.
    await this.twoFactorService.forgetDevices(user.id);
  }

  private async applyAdminPasswordReset(
    user: User,
    resetTokenId: number,
    newPassword: string,
  ): Promise<void> {
    const password = await hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      // 재설정과 세션 발급을 같은 회원 행에서 직렬화한다.
      const { count } = await tx.user.updateMany({
        where: {
          id: user.id,
          role: Role.ADMIN,
          userStatus: UserStatus.ACTIVE,
          password: user.password,
          authVersion: user.authVersion,
        },
        data: { password, authVersion: { increment: 1 } },
      });
      if (count === 0) {
        const current = await tx.user.findUnique({
          where: { id: user.id },
          select: { userStatus: true },
        });
        if (current) this.assertLoginAllowed(current);
        throw new BusinessException(AuthErrors.INVALID_PASSWORD_RESET_TOKEN);
      }

      await this.consumePasswordResetToken(resetTokenId, tx);
      await tx.adminProfile.updateMany({
        where: { userId: user.id, passwordChangeRequired: true },
        data: { passwordChangeRequired: false },
      });
      await this.revokeAllSessions(user.id, tx);
      await this.twoFactorService.forgetDevices(user.id, tx);
    });
  }

  /** 같은 링크로 동시에 요청해도 한 번만 처리한다. */
  private async consumePasswordResetToken(
    id: number,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const now = new Date();
    const { count } = await tx.passwordResetToken.updateMany({
      where: { id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (count === 0) {
      throw new BusinessException(AuthErrors.INVALID_PASSWORD_RESET_TOKEN);
    }
  }

  /** 회원 링크는 회원 API에서만, 관리자 링크는 관리자 API에서만 쓸 수 있다. */
  private async findUsableResetToken(token: string, role: Role) {
    const saved = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashToken(token) },
    });
    if (!saved || saved.usedAt || saved.expiresAt.getTime() <= Date.now()) {
      throw new BusinessException(AuthErrors.INVALID_PASSWORD_RESET_TOKEN);
    }
    const user = await this.usersService.findById(saved.userId);
    if (!user || user.role !== role) {
      throw new BusinessException(AuthErrors.INVALID_PASSWORD_RESET_TOKEN);
    }
    return { saved, user };
  }

  /**
   * 로그인한 회원이 계속 이용할 수 있는 상태인지 확인한다. 인증 Guard가 요청마다 호출한다.
   * 계정 상태와 Access 토큰이 발급된 인증 버전을 검사한다.
   */
  async assertUserActive(userId: number, authVersion = 0): Promise<void> {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new BusinessException(AuthErrors.UNAUTHORIZED);
    }
    this.assertLoginAllowed(user);
    if (user.authVersion !== authVersion) {
      throw new BusinessException(AuthErrors.TOKEN_EXPIRED);
    }
  }

  /** 관리자 상태 변경에서 정지로 바꾼 가장 최근 기록. 기록이 없으면 둘 다 null이다. */
  private async adminBlockDetails(
    adminId: number,
  ): Promise<{ reason: string | null; blockedDate: Date | null }> {
    const log = await this.adminActivityLogs.findLatestStatusChange(
      AdminActivityTarget.ADMIN,
      adminId,
      AdminActivityAction.ADMIN_STATUS_CHANGE,
      UserStatus.BLOCKED,
    );
    return {
      reason: log?.reason ?? null,
      blockedDate: log?.createDate ?? null,
    };
  }

  private assertLoginAllowed(user: Pick<User, 'userStatus'>): void {
    if (user.userStatus === UserStatus.LOCKED) {
      throw new BusinessException(AuthErrors.ACCOUNT_LOCKED);
    }
    if (user.userStatus === UserStatus.BLOCKED) {
      throw new BusinessException(AuthErrors.ACCOUNT_BLOCKED);
    }
    if (user.userStatus !== UserStatus.ACTIVE) {
      throw new BusinessException(AuthErrors.UNAUTHORIZED);
    }
  }

  /** @param onIssued 세션 저장과 같은 트랜잭션에서 함께 처리할 작업 (관리자 로그인 성공 이력) */
  private async issueTokens(
    user: Pick<User, 'id' | 'role' | 'authVersion'>,
    onIssued?: (tx: Prisma.TransactionClient) => Promise<void>,
    rotatingTokenId?: number,
    sessionId: string = randomUUID(),
  ): Promise<RefreshTokenResDto> {
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      role: user.role,
      authVersion: user.authVersion,
      sid: sessionId,
    });
    const refreshToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    const refreshDays = this.config.get('JWT_REFRESH_EXPIRES_IN_DAYS', {
      infer: true,
    });

    await this.prisma.$transaction(async (tx) => {
      // 탈퇴 처리와 세션 발급이 같은 회원 행을 기준으로 순서대로 실행된다.
      const [current] = await tx.$queryRaw<
        Pick<User, 'userStatus' | 'authVersion'>[]
      >`
        SELECT user_status::text AS "userStatus", auth_version AS "authVersion"
        FROM users
        WHERE user_id = ${user.id}
        FOR NO KEY UPDATE
      `;
      if (!current) {
        throw new BusinessException(AuthErrors.UNAUTHORIZED);
      }
      this.assertLoginAllowed(current);
      if (current.authVersion !== user.authVersion) {
        throw new BusinessException(
          rotatingTokenId === undefined
            ? AuthErrors.INVALID_CREDENTIALS
            : AuthErrors.INVALID_REFRESH_TOKEN,
        );
      }

      if (rotatingTokenId !== undefined) {
        const { count } = await tx.refreshToken.updateMany({
          where: {
            id: rotatingTokenId,
            userId: user.id,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { revokedAt: new Date() },
        });
        if (!count) {
          throw new BusinessException(AuthErrors.INVALID_REFRESH_TOKEN);
        }
      }
      const issued = await tx.refreshToken.create({
        data: {
          userId: user.id,
          sessionId,
          tokenHash: this.hashToken(refreshToken),
          expiresAt: new Date(Date.now() + refreshDays * DAY_MS),
        },
      });
      if (rotatingTokenId !== undefined) {
        await tx.pushInstallation.updateMany({
          where: { refreshTokenId: rotatingTokenId, userId: user.id },
          data: { refreshTokenId: issued.id },
        });
      }
      await onIssued?.(tx);
    });

    return {
      accessToken,
      accessTokenExpiresIn: this.config.get('JWT_ACCESS_EXPIRES_IN', {
        infer: true,
      }),
      refreshToken,
    };
  }

  /**
   * 새 기기 확인용 로그인 토큰. Access 토큰과 서명 키를 분리해 일반 API에 쓸 수 없게 한다.
   */
  private signLoginToken(
    user: Pick<User, 'id' | 'authVersion'>,
    deviceIdHash: string,
  ) {
    return this.jwtService.signAsync(
      {
        sub: user.id,
        did: deviceIdHash,
        purpose: LOGIN_TOKEN_PURPOSE,
        authVersion: user.authVersion,
      },
      { secret: this.loginTokenSecret(), expiresIn: LOGIN_TOKEN_TTL },
    );
  }

  /** 로그인 토큰을 확인하고, 그사이 잠기거나 정지된 회원이면 막는다. */
  private async verifyLoginToken(
    loginToken: string,
  ): Promise<{ user: User; deviceIdHash: string }> {
    let payload: {
      sub?: unknown;
      did?: unknown;
      purpose?: unknown;
      authVersion?: unknown;
    };
    try {
      payload = await this.jwtService.verifyAsync(loginToken, {
        secret: this.loginTokenSecret(),
        algorithms: ['HS256'],
      });
    } catch (error) {
      throw new BusinessException(
        AuthErrors.INVALID_LOGIN_TOKEN,
        error instanceof TokenExpiredError
          ? '로그인 확인 시간이 지났습니다. 다시 로그인해 주세요.'
          : undefined,
      );
    }
    if (
      payload.purpose !== LOGIN_TOKEN_PURPOSE ||
      typeof payload.sub !== 'number' ||
      typeof payload.did !== 'string'
    ) {
      throw new BusinessException(AuthErrors.INVALID_LOGIN_TOKEN);
    }

    const user = await this.usersService.findById(payload.sub);
    if (!user || user.authVersion !== (payload.authVersion ?? 0)) {
      throw new BusinessException(AuthErrors.INVALID_LOGIN_TOKEN);
    }
    this.assertLoginAllowed(user);
    return { user, deviceIdHash: payload.did };
  }

  private loginTokenSecret(): string {
    return createHmac(
      'sha256',
      this.config.get('JWT_ACCESS_SECRET', { infer: true }),
    )
      .update('motu:login-verification:v1')
      .digest('hex');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

/**
 * 아이디 일부를 가린다. 앞 3자(8자 미만이면 2자)와 뒤 2자(8자 이상일 때만)를 남긴다.
 * 예) minhyuk01 → min***01, motu01 → mo***
 */
export function maskLoginId(loginId: string): string {
  const long = loginId.length >= 8;
  const head = loginId.slice(0, long ? 3 : 2);
  const tail = long ? loginId.slice(-2) : '';
  return `${head}***${tail}`;
}
