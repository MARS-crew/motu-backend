// npm run build 후 실행. localhost 일회용 DB와 모의 공급자만 사용한다.
import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { hash } from 'argon2';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
    process.env.NODE_ENV !== 'production',
  'localhost 비운영 DB만 허용합니다.',
);
const root = new pg.Client({ connectionString: url.toString() });
const database =
  'motu_expo_push_' + randomUUID().replaceAll('-', '').slice(0, 12);
url.pathname = '/' + database;
const tempRoot = resolve(tmpdir());
const uploads = await mkdtemp(join(tempRoot, 'motu-expo-push-'));
const projectId = '11111111-1111-4111-8111-111111111111';
const apps = [],
  bases = [],
  workers = [],
  providers = [];
const messages = [];
let checks = 0,
  serial = 0,
  event = 0,
  created = false,
  db,
  releaseGate;
let mode = 'expo';
const check = (ok, label) => {
  assert(ok, label);
  checks++;
};
async function call(
  path,
  session,
  { method = 'GET', body, status = 200, instance = 0, code } = {},
) {
  const response = await fetch(bases[instance] + path, {
    method,
    headers: {
      ...(session ? { Authorization: 'Bearer ' + session.accessToken } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(json));
  if (code) {
    assert.equal(json.error.code, code);
  }
  checks++;
  return status < 400 ? json?.data : json.error;
}
const route = (id) => '/users/me/push-installations/' + id;
const defaultSend = async (body) => {
  messages.push(body);
  return { kind: 'ticket', receiptId: randomUUID() };
};
try {
  await root.connect();
  await root.query('CREATE DATABASE "' + database + '"');
  created = true;
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    NODE_ENV: 'test',
    BREVO_API_KEY: '',
    SMS_SENDER: '',
    FILE_STORAGE_DRIVER: 'local',
    FILE_LOCAL_DIRECTORY: uploads,
    PUSH_DELIVERY_MODE: 'expo',
    EXPO_PROJECT_ID: projectId,
    EXPO_ACCESS_TOKEN: 'isolated-fake-token',
  });
  await promisify(execFile)(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { timeout: 60000 },
  );
  db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  const { NestFactory } = await import('@nestjs/core');
  const { ConfigService } = await import('@nestjs/config');
  const { AppModule } = await import('../dist/app.module.js');
  const { setupApp } = await import('../dist/setup-app.js');
  const { setupSwagger } = await import('../dist/config/swagger.config.js');
  const { PrismaService } =
    await import('../dist/common/prisma/prisma.service.js');
  const { NotificationsService } =
    await import('../dist/modules/notifications/notifications.service.js');
  const { NotificationSettingsService } =
    await import('../dist/modules/notifications/notification-settings.service.js');
  const { PushDispatcherService } =
    await import('../dist/modules/notifications/push/push-dispatcher.service.js');
  const { ExpoPushClient } =
    await import('../dist/modules/notifications/push/expo-push.client.js');
  const { ListingActivationService } =
    await import('../dist/modules/listing-applications/listing-activation.service.js');
  const { AuthService } = await import('../dist/modules/auth/auth.service.js');
  const { MailSender } = await import('../dist/common/mail/mail-sender.js');
  const { SmsSender } = await import('../dist/common/sms/sms-sender.js');
  for (let i = 0; i < 2; i++) {
    const app = await NestFactory.create(AppModule, { logger: false });
    apps.push(app);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    config.get = (key, ...args) =>
      key === 'PUSH_DELIVERY_MODE' ? mode : get(key, ...args);
    for (const sender of [MailSender, SmsSender]) {
      app.get(sender).send = async () => {
        throw new Error('실제 메일·SMS 금지');
      };
    }
    const provider = app.get(ExpoPushClient);
    provider.send = defaultSend;
    provider.receipt = async () => ({ kind: 'accepted' });
    providers.push(provider);
    const worker = app.get(PushDispatcherService);
    worker.onModuleInit = () => {};
    workers.push(worker);
    setupApp(app);
    setupSwagger(app);
    await app.listen(0, '127.0.0.1');
    app.get(ListingActivationService).onModuleDestroy();
    bases.push(
      'http://127.0.0.1:' + app.getHttpServer().address().port + '/api',
    );
  }
  const prisma = apps[0].get(PrismaService);
  const producer = apps[0].get(NotificationsService);
  const password = 'Push-test1!';
  const passwordHash = await hash(password);
  async function member(role = 'USER') {
    const loginId = 'push' + String(++serial).padStart(3, '0');
    const user = await prisma.user.create({
      data: {
        loginId,
        nickname: loginId,
        email: loginId + '@motu.test',
        password: passwordHash,
        birthDate: new Date('2000-01-01'),
        termsAgreed: true,
        privacyAgreed: true,
        marketingAgreed: false,
        role,
      },
    });
    const session = await call('/auth/login', null, {
      method: 'POST',
      body: { loginId, password },
    });
    return { ...user, ...session };
  }
  function registration(
    user,
    token = 'ExpoPushToken[' + randomUUID().replaceAll('-', '') + ']',
  ) {
    return {
      expoPushToken: token,
      platform: 'android',
      projectId,
      refreshToken: user.refreshToken,
    };
  }
  async function setupDevice() {
    const user = await member();
    const id = randomUUID(),
      body = registration(user);
    await call(route(id), user, { method: 'PUT', body });
    return { user, id, body };
  }
  async function emit(userId, type = 'ORDER', tx) {
    const key = String(++event);
    return type === 'ORDER'
      ? producer.createOrderFilled(
          {
            userId,
            tradeId: key,
            orderId: key,
            stockId: 1,
            stockName: '모투',
            side: 'BUY',
            quantity: '2',
            price: '100',
            occurredAt: new Date(),
          },
          tx,
        )
      : producer.createTargetPriceReached(
          {
            userId,
            alertId: key,
            revision: key,
            stockId: 1,
            stockName: '모투',
            targetPrice: '100',
            reachedPrice: '100',
            occurredAt: new Date(),
          },
          tx,
        );
  }
  const jobs = (notificationId) =>
    prisma.pushDelivery.findMany({ where: { notificationId } });
  const job = async (notificationId) => (await jobs(notificationId))[0];
  const due = (id) =>
    prisma.pushDelivery.update({
      where: { id },
      data: { nextAttemptAt: new Date(0) },
    });
  const run = () => workers[0].runOnce();
  const primary = await setupDevice();
  const other = await member();
  const admin = await member('ADMIN');
  const spec = await (await fetch(bases[0] + '/docs-json')).json();
  check(
    spec.paths['/api/users/me/push-installations/{installationId}'].put &&
      spec.paths['/api/users/me/push-installations/{installationId}'].delete,
    'Swagger 두 API',
  );
  await call(route(randomUUID()), null, {
    method: 'PUT',
    body: primary.body,
    status: 401,
  });
  await call(route(randomUUID()), admin, {
    method: 'PUT',
    body: registration(admin),
    status: 403,
  });
  await call(route('invalid'), primary.user, {
    method: 'PUT',
    body: primary.body,
    status: 400,
  });
  for (const body of [
    {},
    null,
    [],
    { ...primary.body, userId: other.id },
    { ...primary.body, expoPushToken: 'FCM-token' },
    { ...primary.body, platform: 'web' },
    { ...primary.body, refreshToken: 'x'.repeat(43) },
  ]) {
    await call(route(randomUUID()), primary.user, {
      method: 'PUT',
      body,
      status: body?.refreshToken === 'x'.repeat(43) ? 409 : 400,
    });
  }
  await call(route(randomUUID()), primary.user, {
    method: 'PUT',
    body: { ...primary.body, refreshToken: other.refreshToken },
    status: 409,
    code: 'PUSH_INVALID_SESSION',
  });
  await call(route(randomUUID()), primary.user, {
    method: 'PUT',
    body: { ...primary.body, projectId: randomUUID() },
    status: 400,
    code: 'PUSH_PROJECT_MISMATCH',
  });
  const beforeRegister = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: primary.id },
  });
  const same = await call(route(primary.id), primary.user, {
    method: 'PUT',
    body: primary.body,
  });
  check(
    same.version === beforeRegister.version &&
      !('expoPushToken' in same) &&
      !('refreshToken' in same),
    '등록 멱등성과 응답 비밀 제외',
  );
  const ownerBefore = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: primary.id },
  });
  const intruder = await setupDevice();
  const intruderBefore = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: intruder.id },
  });
  await Promise.all(
    [0, 1].map((instance) =>
      call(route(primary.id), intruder.user, {
        method: 'PUT',
        body: intruder.body,
        instance,
        status: 409,
        code: 'PUSH_INSTALLATION_IN_USE',
      }),
    ),
  );
  assert.deepEqual(
    await prisma.pushInstallation.findUniqueOrThrow({
      where: { id: primary.id },
    }),
    ownerBefore,
  );
  checks++;
  assert.deepEqual(
    await prisma.pushInstallation.findUniqueOrThrow({
      where: { id: intruder.id },
    }),
    intruderBefore,
  );
  checks++;
  await call(route(primary.id), other, {
    method: 'DELETE',
    status: 404,
    code: 'PUSH_INSTALLATION_NOT_FOUND',
  });
  const secondId = randomUUID();
  await call(route(secondId), primary.user, {
    method: 'PUT',
    body: registration(primary.user),
  });
  const order = await emit(primary.user.id),
    price = await emit(primary.user.id, 'PRICE');
  check(
    (await jobs(order.notification.id)).length === 2 &&
      (await jobs(price.notification.id)).length === 2,
    'ORDER/PRICE 다중 기기 발송 대기',
  );
  await Promise.all([workers[0].runOnce(), workers[1].runOnce()]);
  check(messages.length === 4, '두 서버 동시 선점은 기기별 한 번만 전송');
  check(
    (await job(order.notification.id)).status === 'RECEIPT',
    'ticket은 사용자 수신 완료가 아님',
  );
  await prisma.pushDelivery.updateMany({
    where: { status: 'RECEIPT' },
    data: { nextAttemptAt: new Date(0) },
  });
  await run();
  check(
    (await prisma.pushDelivery.count({ where: { status: 'ACCEPTED' } })) === 4,
    'receipt 공급자 접수 결과 저장',
  );
  check(
    (await prisma.pushDeliveryResult.count()) === 8,
    'SEND/RECEIPT 시도 결과 별도 보존',
  );
  check(
    !(
      await prisma.notification.findUniqueOrThrow({
        where: { id: order.notification.id },
      })
    ).isRead,
    '수신 성공은 읽음으로 바꾸지 않음',
  );
  await call(
    '/notifications/' + order.notification.id + '/read',
    primary.user,
    { method: 'PATCH' },
  );
  check(
    (await call('/notifications/unread-count', primary.user)).unreadCount === 1,
    '기존 알림 읽음·미확인 수',
  );
  const duplicateEvent = {
    userId: primary.user.id,
    tradeId: 'duplicate',
    orderId: 'duplicate',
    stockId: 1,
    stockName: '모투',
    side: 'SELL',
    quantity: '1',
    price: '100',
    occurredAt: new Date(),
  };
  const duplicates = await Promise.all([
    producer.createOrderFilled(duplicateEvent),
    apps[1].get(NotificationsService).createOrderFilled(duplicateEvent),
  ]);
  check(
    duplicates.filter((x) => x.created).length === 1 &&
      (await jobs(duplicates[0].notification.id)).length === 2,
    '중복 이벤트·발송 대기 유일성',
  );
  await run();
  const count = await prisma.notification.count();
  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await emit(primary.user.id, 'ORDER', tx);
      throw new Error('rollback');
    }),
  );
  check(
    (await prisma.notification.count()) === count,
    '거래 실패 시 알림·발송 대기 롤백',
  );
  await db.query(`CREATE FUNCTION reject_push_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected outbox error'; END $$;
    CREATE TRIGGER reject_push_outbox BEFORE INSERT ON push_deliveries FOR EACH ROW EXECUTE FUNCTION reject_push_outbox();`);
  await assert.rejects(emit(primary.user.id));
  check(
    (await prisma.notification.count()) === count,
    '발송 대기 저장 실패 시 알림도 롤백',
  );
  await db.query(
    'DROP TRIGGER reject_push_outbox ON push_deliveries; DROP FUNCTION reject_push_outbox()',
  );
  const draft = await producer.createDraftExpiring(
    {
      userId: primary.user.id,
      applicationId: 1,
      serviceName: '모투',
      expiresAt: new Date(Date.now() + 86400000),
    },
    prisma,
  );
  check(
    (await jobs(draft.notification.id)).length === 0,
    '임시저장 만료 안내는 푸시 제외',
  );
  mode = 'off';
  const offEvent = await emit(primary.user.id);
  check(
    (await jobs(offEvent.notification.id)).length === 0,
    '실제 발송 OFF면 앱 내 알림만 저장',
  );
  mode = 'expo';
  const noDevice = await emit(other.id);
  check(
    (await jobs(noDevice.notification.id)).length === 0,
    '기기 없는 회원에게 과거 알림을 재발송하지 않음',
  );
  await call(route(secondId), primary.user, { method: 'DELETE', status: 204 });
  await call(route(secondId), primary.user, { method: 'DELETE', status: 204 });
  const removed = await emit(primary.user.id);
  check(
    (await jobs(removed.notification.id)).length === 1,
    '다른 기기 해제 시 나머지 유지',
  );
  await run();
  // 최신 수신 설정은 큐 생성 뒤 변경해도 적용된다.
  const disabled = await setupDevice();
  const blockedPush = await emit(disabled.user.id);
  await call('/users/me/notification-settings', disabled.user, {
    method: 'PATCH',
    body: { isPushEnabled: false },
  });
  await run();
  check(
    (await job(blockedPush.notification.id)).reason === 'PUSH_DISABLED',
    '대기 후 전체 OFF 차단',
  );
  check(
    (await prisma.notification.count({
      where: { userId: disabled.user.id },
    })) === 1,
    'OFF여도 앱 내 이력 유지',
  );
  const night = await setupDevice();
  await call('/users/me/notification-settings', night.user, {
    method: 'PATCH',
    body: { nightPushEnabled: false },
  });
  const atNight = await emit(night.user.id);
  const settings = apps[0].get(NotificationSettingsService);
  const originalDecision = settings.getPushDecision.bind(settings);
  settings.getPushDecision = (id) =>
    originalDecision(id, new Date('2026-12-03T21:00:00+09:00'));
  await run();
  settings.getPushDecision = originalDecision;
  check(
    (await job(atNight.notification.id)).reason === 'NIGHT_PUSH_DISABLED',
    '한국 야간 동의 차단',
  );
  const inactive = await setupDevice();
  const inactiveEvent = await emit(inactive.user.id);
  await prisma.user.update({
    where: { id: inactive.user.id },
    data: { userStatus: 'BLOCKED' },
  });
  await run();
  check(
    (await job(inactiveEvent.notification.id)).reason === 'USER_UNAVAILABLE',
    '정지 회원 발송 차단',
  );
  const loggedOut = await setupDevice();
  const logoutEvent = await emit(loggedOut.user.id);
  await call('/auth/logout', null, {
    method: 'POST',
    body: { refreshToken: loggedOut.user.refreshToken },
  });
  await run();
  check(
    (await job(logoutEvent.notification.id)).status === 'SKIPPED',
    '로그아웃 세션은 기기로 발송하지 않음',
  );
  const rotating = await setupDevice();
  const refreshEvent = await emit(rotating.user.id);
  const refreshed = await call('/auth/refresh', null, {
    method: 'POST',
    body: { refreshToken: rotating.user.refreshToken },
  });
  const activeDevice = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: rotating.id },
    include: { refreshToken: true },
  });
  check(
    !activeDevice.refreshToken.revokedAt,
    '재발급 시 기기를 새 세션 토큰으로 원자적 이동',
  );
  await call(route(rotating.id), rotating.user, {
    method: 'PUT',
    body: rotating.body,
    status: 409,
    code: 'PUSH_INVALID_SESSION',
  });
  const registeredAfterRefresh = await call(route(rotating.id), rotating.user, {
    method: 'PUT',
    body: { ...rotating.body, refreshToken: refreshed.refreshToken },
  });
  check(
    registeredAfterRefresh.version === activeDevice.version,
    '409 뒤 최신 세션으로 본문을 다시 만들면 같은 기기 등록 복구',
  );
  await run();
  check(
    (await job(refreshEvent.notification.id)).status === 'RECEIPT',
    '재발급 전 발송 대기도 정상 유지',
  );
  await call('/auth/logout', null, {
    method: 'POST',
    body: { refreshToken: refreshed.refreshToken },
  });
  const switched = await setupDevice();
  const oldAccountEvent = await emit(switched.user.id);
  await call(route(switched.id), switched.user, {
    method: 'DELETE',
    status: 204,
  });
  await call('/auth/logout', null, {
    method: 'POST',
    body: { refreshToken: switched.user.refreshToken },
  });
  await call(route(switched.id), other, {
    method: 'PUT',
    body: registration(other),
  });
  await call(route(switched.id), switched.user, {
    method: 'DELETE',
    status: 404,
  });
  await run();
  check(
    (await job(oldAccountEvent.notification.id)).status === 'SKIPPED',
    '계정 전환 전 알림은 새 계정 기기로 발송하지 않음',
  );
  // 이미 발송한 기기의 결과가 늦게 와도 새 토큰 등록을 해제할 수 없어야 한다.
  const late = await setupDevice();
  const lateEvent = await emit(late.user.id);
  let entered;
  const waiting = new Promise((done) => {
    entered = done;
  });
  const gate = new Promise((done) => {
    releaseGate = done;
  });
  providers[0].send = async () => {
    entered();
    await gate;
    return {
      kind: 'error',
      code: 'DeviceNotRegistered',
      retryable: false,
      deactivate: true,
    };
  };
  const sending = run();
  await waiting;
  const newBody = registration(late.user);
  await call(route(late.id), late.user, { method: 'PUT', body: newBody });
  releaseGate();
  await sending;
  providers[0].send = defaultSend;
  check(
    (
      await prisma.pushInstallation.findUniqueOrThrow({
        where: { id: late.id },
      })
    ).isActive,
    '늦은 미등록 응답이 새 토큰을 해제하지 않음',
  );
  check(
    (await job(lateEvent.notification.id)).status === 'FAILED',
    '이전 발송 결과는 별도 보존',
  );
  const invalid = await setupDevice(),
    invalidEvent = await emit(invalid.user.id);
  providers[0].send = async () => ({
    kind: 'error',
    code: 'DeviceNotRegistered',
    retryable: false,
    deactivate: true,
  });
  await run();
  providers[0].send = defaultSend;
  check(
    !(
      await prisma.pushInstallation.findUniqueOrThrow({
        where: { id: invalid.id },
      })
    ).isActive,
    '유효한 최신 미등록 토큰은 해제',
  );
  const retry = await setupDevice(),
    retryEvent = await emit(retry.user.id);
  providers[0].send = async () => ({
    kind: 'error',
    code: 'HTTP_429',
    retryable: true,
  });
  for (let i = 1; i <= 5; i++) {
    if (i > 1) {
      await due((await job(retryEvent.notification.id)).id);
    }
    await run();
    const value = await job(retryEvent.notification.id);
    check(
      value.attempts === i && value.status === (i < 5 ? 'PENDING' : 'FAILED'),
      '최대 5회 제한 재시도 ' + i,
    );
  }
  providers[0].send = defaultSend;
  const unknown = await setupDevice(),
    unknownEvent = await emit(unknown.user.id);
  providers[0].send = async () => ({
    kind: 'unknown',
    code: 'SEND_NETWORK_UNKNOWN',
  });
  await run();
  providers[0].send = defaultSend;
  await run();
  check(
    (await job(unknownEvent.notification.id)).status === 'UNKNOWN' &&
      (await job(unknownEvent.notification.id)).attempts === 1,
    '불명확 발송은 자동 재전송하지 않음',
  );
  const expired = await setupDevice(),
    expiredEvent = await emit(expired.user.id);
  await prisma.pushDelivery.update({
    where: { id: (await job(expiredEvent.notification.id)).id },
    data: { expiresAt: new Date(0) },
  });
  await run();
  check(
    (await job(expiredEvent.notification.id)).reason === 'EXPIRED',
    '발송 유효기간 확인',
  );
  const crashed = await setupDevice(),
    crashedEvent = await emit(crashed.user.id);
  const crashedJob = await job(crashedEvent.notification.id),
    leaseId = randomUUID();
  await prisma.pushDelivery.update({
    where: { id: crashedJob.id },
    data: { status: 'SENDING', leaseId, lockedUntil: new Date(0) },
  });
  await prisma.pushDeliveryResult.create({
    data: {
      id: leaseId,
      deliveryId: crashedJob.id,
      phase: 'SEND',
      outcome: 'REQUESTED',
    },
  });
  await run();
  check(
    (await job(crashedEvent.notification.id)).status === 'UNKNOWN',
    '서버 종료로 남은 전송은 중복 없이 불명확 처리',
  );
  const receiptMissing = await setupDevice(),
    missingEvent = await emit(receiptMissing.user.id);
  await run();
  const missingJob = await job(missingEvent.notification.id);
  await due(missingJob.id);
  providers[0].receipt = async () => ({ kind: 'pending' });
  await run();
  check(
    (await job(missingEvent.notification.id)).status === 'RECEIPT',
    'receipt 미도착은 원문 재전송 없이 재조회',
  );
  await prisma.pushDelivery.update({
    where: { id: missingJob.id },
    data: { receiptDeadline: new Date(0), nextAttemptAt: new Date(0) },
  });
  await run();
  providers[0].receipt = async () => ({ kind: 'accepted' });
  check(
    (await job(missingEvent.notification.id)).status === 'UNKNOWN',
    'receipt 조회 만료',
  );
  for (const expired of [false, true]) {
    const terminal = await setupDevice();
    const terminalEvent = await emit(terminal.user.id);
    await run();
    const terminalJob = await job(terminalEvent.notification.id);
    await prisma.pushDelivery.update({
      where: { id: terminalJob.id },
      data: {
        nextAttemptAt: new Date(0),
        ...(expired ? { expiresAt: new Date(0) } : {}),
      },
    });
    let receiptCalls = 0;
    providers[0].receipt = async () => {
      receiptCalls++;
      return { kind: 'error', code: 'MessageRateExceeded', retryable: true };
    };
    await run();
    const failed = await job(terminalEvent.notification.id);
    check(
      failed.status === 'FAILED' && failed.reason === 'MessageRateExceeded',
      '확정 receipt 오류는 발송 유효기간과 관계없이 FAILED ' + expired,
    );
    const result = await prisma.pushDeliveryResult.findFirstOrThrow({
      where: { deliveryId: failed.id, phase: 'RECEIPT' },
    });
    check(
      result.outcome === 'FAILED' && result.errorCode === 'MessageRateExceeded',
      'receipt 최종 실패 사유·시각 보존',
    );
    await due(failed.id);
    await run();
    check(
      receiptCalls === 1 &&
        (await job(terminalEvent.notification.id)).attempts === 1 &&
        messages.filter(
          (m) => m.data.notificationId === terminalEvent.notification.id,
        ).length === 1,
      '실패 receipt는 다시 조회하거나 원문을 재전송하지 않음',
    );
    providers[0].receipt = async () => ({ kind: 'accepted' });
  }
  const networkReceipt = await setupDevice();
  const networkReceiptEvent = await emit(networkReceipt.user.id);
  await run();
  const networkReceiptJob = await job(networkReceiptEvent.notification.id);
  await due(networkReceiptJob.id);
  providers[0].receipt = async () => ({
    kind: 'error',
    code: 'RECEIPT_NETWORK_ERROR',
    retryable: true,
  });
  await run();
  check(
    (await job(networkReceiptEvent.notification.id)).status === 'RECEIPT',
    'receipt 통신 실패는 확정 실패와 구분해 조회만 재시도',
  );
  providers[0].receipt = async () => ({ kind: 'accepted' });
  await due(networkReceiptJob.id);
  await run();
  check(
    (await job(networkReceiptEvent.notification.id)).status === 'ACCEPTED' &&
      messages.filter(
        (m) => m.data.notificationId === networkReceiptEvent.notification.id,
      ).length === 1,
    'receipt 통신 복구 후 원문 재전송 없이 결과 확인',
  );
  // 비밀번호 재설정 등 전체 세션 폐기도 동일하게 적용된다.
  const revoked = await setupDevice(),
    revokedEvent = await emit(revoked.user.id);
  await apps[0].get(AuthService).revokeAllSessions(revoked.user.id);
  await run();
  check(
    (await job(revokedEvent.notification.id)).status === 'SKIPPED',
    '전체 세션 폐기 시 푸시 차단',
  );
  // 결과 DB가 실패해도 외부 전송을 다시 실행하지 않는다.
  const storageFailure = await setupDevice();
  const storageEvent = await emit(storageFailure.user.id);
  await db.query(`CREATE FUNCTION reject_push_result() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected result error'; END $$;
    CREATE TRIGGER reject_push_result BEFORE UPDATE ON push_delivery_results FOR EACH ROW EXECUTE FUNCTION reject_push_result();`);
  await run();
  const storedJob = await job(storageEvent.notification.id);
  check(storedJob.status === 'SENDING', '결과 저장 실패 시 선점 기록 보존');
  await db.query(
    'DROP TRIGGER reject_push_result ON push_delivery_results; DROP FUNCTION reject_push_result()',
  );
  await prisma.pushDelivery.update({
    where: { id: storedJob.id },
    data: { lockedUntil: new Date(0) },
  });
  await run();
  check(
    (await job(storageEvent.notification.id)).status === 'UNKNOWN' &&
      messages.filter(
        (m) => m.data.notificationId === storageEvent.notification.id,
      ).length === 1,
    '결과 DB 실패 복구 중 재발송 방지',
  );
  const badReceipt = await setupDevice();
  const badReceiptEvent = await emit(badReceipt.user.id);
  await run();
  await due((await job(badReceiptEvent.notification.id)).id);
  providers[0].receipt = async () => ({
    kind: 'error',
    code: 'DeviceNotRegistered',
    retryable: false,
    deactivate: true,
  });
  await run();
  providers[0].receipt = async () => ({ kind: 'accepted' });
  check(
    !(
      await prisma.pushInstallation.findUniqueOrThrow({
        where: { id: badReceipt.id },
      })
    ).isActive,
    'receipt 미등록 결과도 기기 해제',
  );
  const moved = await setupDevice();
  const movedEvent = await emit(moved.user.id);
  const replacementId = randomUUID();
  await call(route(replacementId), moved.user, {
    method: 'PUT',
    body: moved.body,
  });
  await run();
  check(
    (await job(movedEvent.notification.id)).status === 'SKIPPED' &&
      !(
        await prisma.pushInstallation.findUniqueOrThrow({
          where: { id: moved.id },
        })
      ).isActive,
    '같은 Expo 토큰의 설치 이동은 이전 작업 무효화',
  );
  const withdrawn = await setupDevice();
  const withdrawnEvent = await emit(withdrawn.user.id);
  await prisma.user.update({
    where: { id: withdrawn.user.id },
    data: { userStatus: 'WITHDRAWN', isDeleted: true },
  });
  await run();
  check(
    (await job(withdrawnEvent.notification.id)).reason === 'USER_UNAVAILABLE',
    '탈퇴 상태 발행 차단',
  );
  // 재발급 저장이 실패하면 이전 세션과 기기 연결을 보존해야 한다.
  const failedRotation = await setupDevice();
  const beforeRotation = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: failedRotation.id },
  });
  await db.query(`CREATE FUNCTION reject_push_rotation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.user_id = ${failedRotation.user.id} THEN RAISE EXCEPTION 'injected token error'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER reject_push_rotation BEFORE INSERT ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION reject_push_rotation();`);
  await call('/auth/refresh', null, {
    method: 'POST',
    body: { refreshToken: failedRotation.user.refreshToken },
    status: 500,
  });
  const afterFailedRotation = await prisma.pushInstallation.findUniqueOrThrow({
    where: { id: failedRotation.id },
    include: { refreshToken: true },
  });
  check(
    beforeRotation.refreshTokenId === afterFailedRotation.refreshTokenId &&
      !afterFailedRotation.refreshToken.revokedAt,
    '새 토큰 저장 실패 시 이전 세션 폐기·기기 연결 이동 롤백',
  );
  await db.query(
    'DROP TRIGGER reject_push_rotation ON refresh_tokens; DROP FUNCTION reject_push_rotation()',
  );
  await call('/auth/refresh', null, {
    method: 'POST',
    body: { refreshToken: failedRotation.user.refreshToken },
  });
  console.log(
    JSON.stringify({
      result: 'PASS',
      checks,
      isolatedDatabase: true,
      twoServers: true,
      realExpoRequests: 0,
      productionChanged: false,
    }),
  );
} finally {
  releaseGate?.();
  for (const app of apps.reverse()) {
    await app.close();
  }
  if (db) {
    await db.end();
  }
  if (created) {
    await root.query('DROP DATABASE "' + database + '" WITH (FORCE)');
  }
  await root.end();
  assert(
    dirname(resolve(uploads)) === tempRoot &&
      basename(uploads).startsWith('motu-expo-push-'),
  );
  await rm(uploads, { recursive: true, force: true });
}
