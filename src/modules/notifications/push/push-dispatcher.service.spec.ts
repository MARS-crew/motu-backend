import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { EnvironmentVariables } from '../../../config/env.validation.js';
import {
  PushDelivery,
  PushDeliveryStatus as Status,
} from '../../../generated/prisma/client.js';
import { NotificationSettingsService } from '../notification-settings.service.js';
import { ExpoPushClient, PushProviderResult } from './expo-push.client.js';
import { PushDispatcherService } from './push-dispatcher.service.js';

function receiptWorker(result: PushProviderResult, expired = false) {
  const job: PushDelivery = {
    id: 'delivery',
    notificationId: 1,
    installationId: 'installation',
    installationVersion: 1,
    userId: 1,
    status: Status.CHECKING,
    attempts: 1,
    nextAttemptAt: new Date(0),
    expiresAt: new Date(expired ? 0 : Date.now() + 15 * 60_000),
    receiptId: 'receipt',
    receiptDeadline: new Date(Date.now() + 23 * 3600_000),
    leaseId: 'lease',
    lockedUntil: new Date(Date.now() + 30_000),
    reason: null,
    createDate: new Date(),
    modifiedDate: new Date(),
  };
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([{ id: job.id }])
      .mockResolvedValue([]),
    pushDelivery: {
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ ...job, status: Status.RECEIPT }),
      update: vi.fn().mockResolvedValue(job),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    pushDeliveryResult: {
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    pushInstallation: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  const provider = {
    send: vi.fn(),
    receipt: vi.fn().mockResolvedValue(result),
  };
  const worker = new PushDispatcherService(
    prisma,
    { get: () => 'expo' } as unknown as ConfigService<
      EnvironmentVariables,
      true
    >,
    {} as NotificationSettingsService,
    provider as unknown as ExpoPushClient,
  );
  return { worker, tx, provider, job };
}

describe('푸시 receipt 작업 결과', () => {
  it.each([
    ['MessageRateExceeded', true, false],
    ['MessageRateExceeded', true, true],
    ['TOO_MANY_REQUESTS', true, false],
    ['HTTP_429', true, false],
    ['HTTP_503', true, false],
    ['InvalidCredentials', false, false],
  ] as const)(
    '확정 오류 %s는 retryable=%s·발송기한 경과=%s여도 FAILED다',
    async (code, retryable, expired) => {
      const { worker, tx, provider, job } = receiptWorker(
        { kind: 'error', code, retryable },
        expired,
      );
      await worker.runOnce();
      expect(tx.pushDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: job.id, leaseId: job.leaseId, status: Status.CHECKING },
        data: {
          status: Status.FAILED,
          reason: code,
          leaseId: null,
          lockedUntil: null,
        },
      });
      expect(tx.pushDeliveryResult.update).toHaveBeenCalledWith({
        where: { id: job.leaseId },
        data: {
          outcome: Status.FAILED,
          errorCode: code,
          receiptId: job.receiptId,
          finishedAt: expect.any(Date),
        },
      });
      expect(provider.receipt).toHaveBeenCalledOnce();
      expect(provider.send).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ kind: 'pending' }, 'RECEIPT_PENDING'],
    [
      { kind: 'error', code: 'RECEIPT_NETWORK_ERROR', retryable: true },
      'RECEIPT_NETWORK_ERROR',
    ],
  ] as const)(
    '미도착·조회 통신 장애만 재조회한다: %j',
    async (result, reason) => {
      const { worker, tx, provider } = receiptWorker(result);
      await worker.runOnce();
      const finish = tx.pushDelivery.updateMany.mock.calls.find(
        ([args]) => args.data.reason === reason,
      )?.[0];
      expect(finish?.data).toMatchObject({ status: Status.RECEIPT, reason });
      expect(finish?.data.nextAttemptAt.getTime()).toBeGreaterThan(
        Date.now() + 14 * 60_000,
      );
      expect(provider.send).not.toHaveBeenCalled();
    },
  );

  it('DeviceNotRegistered 확정 실패는 해당 기기 버전만 해제한다', async () => {
    const { worker, tx, job } = receiptWorker({
      kind: 'error',
      code: 'DeviceNotRegistered',
      retryable: false,
      deactivate: true,
    });
    await worker.runOnce();
    expect(tx.pushInstallation.updateMany).toHaveBeenCalledWith({
      where: {
        id: job.installationId,
        version: job.installationVersion,
        userId: job.userId,
      },
      data: { isActive: false, expoPushToken: null, version: { increment: 1 } },
    });
    expect(tx.pushDeliveryResult.update.mock.calls[0][0].data.outcome).toBe(
      Status.FAILED,
    );
  });
});
