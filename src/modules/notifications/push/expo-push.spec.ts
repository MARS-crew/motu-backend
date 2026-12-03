import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EnvironmentVariables,
  validateEnv,
} from '../../../config/env.validation.js';
import { RegisterPushInstallationReqDto } from '../dto/req/register-push-installation-req.dto.js';
import { ExpoPushClient } from './expo-push.client.js';

const project = '11111111-1111-4111-8111-111111111111';
const valid = {
  expoPushToken: 'ExpoPushToken[abcdefghijklmnopqrstuv]',
  platform: 'android',
  projectId: project,
  refreshToken: 'r'.repeat(43),
};
const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});
describe('푸시 기기 입력', () => {
  it('Android/iOS와 두 Expo 토큰 접두사를 허용한다', async () => {
    for (const platform of ['android', 'ios']) {
      for (const prefix of ['ExpoPushToken', 'ExponentPushToken']) {
        expect(
          await pipe.transform(
            {
              ...valid,
              platform,
              expoPushToken: prefix + '[abcdefghijklmnopqrstuv]',
            },
            { type: 'body', metatype: RegisterPushInstallationReqDto },
          ),
        ).toBeDefined();
      }
    }
  });
  it.each([
    {},
    null,
    [],
    { ...valid, userId: 1 },
    { ...valid, platform: 'web' },
    { ...valid, platform: null },
    { ...valid, projectId: 'invalid' },
    { ...valid, expoPushToken: 'nativeFCMToken' },
    { ...valid, expoPushToken: null },
    { ...valid, refreshToken: null },
    { ...valid, refreshToken: 'short' },
  ])('잘못된 요청 거절 %j', async (value) => {
    await expect(
      pipe.transform(value, {
        type: 'body',
        metatype: RegisterPushInstallationReqDto,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('기본 OFF이며 ON은 프로젝트·서버 인증 토큰이 필요하다', () => {
    const env = {
      DATABASE_URL: 'postgresql://localhost/test',
      JWT_ACCESS_SECRET: 'x'.repeat(32),
    };
    expect(validateEnv(env).PUSH_DELIVERY_MODE).toBe('off');
    expect(() => validateEnv({ ...env, PUSH_DELIVERY_MODE: 'expo' })).toThrow();
    expect(() => validateEnv({ ...env, PUSH_DELIVERY_MODE: 'true' })).toThrow();
    expect(
      validateEnv({
        ...env,
        PUSH_DELIVERY_MODE: 'expo',
        EXPO_PROJECT_ID: project,
        EXPO_ACCESS_TOKEN: 'server-secret',
      }).PUSH_DELIVERY_MODE,
    ).toBe('expo');
  });
});

describe('Expo 공급자 HTTP 처리', () => {
  const config = {
    get: (key: string) =>
      ({ PUSH_DELIVERY_MODE: 'expo', EXPO_ACCESS_TOKEN: 'server-secret' })[key],
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const client = new ExpoPushClient(config);
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());
  const respond = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  it('실제 발송 OFF에서는 외부 호출이 없다', async () => {
    const off = new ExpoPushClient({
      get: () => 'off',
    } as unknown as ConfigService<EnvironmentVariables, true>);
    expect((await off.send({})).kind).toBe('error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('접수 ID를 보존하며 고정 Expo 호스트와 서버 인증을 사용한다', async () => {
    respond({ data: { status: 'ok', id: 'receipt-1' } });
    expect(await client.send({ to: valid.expoPushToken })).toEqual({
      kind: 'ticket',
      receiptId: 'receipt-1',
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://exp.host/--/api/v2/push/send',
    );
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      'Bearer server-secret',
    );
  });
  it.each([429, 500, 503])(
    'HTTP %i는 제한적으로 재시도한다',
    async (status) => {
      respond({}, status);
      expect(await client.send({})).toMatchObject({
        kind: 'error',
        retryable: true,
      });
    },
  );
  it.each([400, 401, 403])(
    'HTTP %i는 자동 재시도하지 않는다',
    async (status) => {
      respond({}, status);
      expect(await client.send({})).toMatchObject({
        kind: 'error',
        retryable: false,
      });
    },
  );
  it('미등록 토큰은 해제 대상으로 분류한다', async () => {
    respond({
      data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
    });
    expect(await client.send({})).toMatchObject({
      kind: 'error',
      deactivate: true,
    });
  });
  it('발송 네트워크 오류는 불명확, receipt 조회 오류는 재조회한다', async () => {
    fetchMock.mockRejectedValue(new Error('timeout'));
    expect(await client.send({})).toEqual({
      kind: 'unknown',
      code: 'SEND_NETWORK_UNKNOWN',
    });
    expect(await client.receipt('r')).toMatchObject({
      kind: 'error',
      retryable: true,
    });
  });
  it('잘못된 응답을 성공으로 취급하지 않는다', async () => {
    respond({ data: { status: 'ok' } });
    expect((await client.send({})).kind).toBe('unknown');
  });
  it('receipt가 아직 없거나 공급자가 접수한 상태를 구분한다', async () => {
    respond({ data: {} });
    expect(await client.receipt('r')).toEqual({ kind: 'pending' });
    respond({ data: { r: { status: 'ok' } } });
    expect(await client.receipt('r')).toEqual({ kind: 'accepted' });
  });
});
