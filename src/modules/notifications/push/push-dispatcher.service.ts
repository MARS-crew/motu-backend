import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { EnvironmentVariables } from '../../../config/env.validation.js';
import {
  Prisma,
  PushDelivery,
  PushDeliveryStatus as Status,
} from '../../../generated/prisma/client.js';
import { NotificationSettingsService } from '../notification-settings.service.js';
import { ExpoPushClient, PushProviderResult } from './expo-push.client.js';

@Injectable()
export class PushDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushDispatcherService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private stopped = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly settings: NotificationSettingsService,
    private readonly provider: ExpoPushClient,
  ) {}

  onModuleInit() {
    if (this.enabled()) {
      this.timer = setInterval(() => {
        void this.runOnce();
      }, 5000);
      this.timer.unref();
    }
  }
  async onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }
  runOnce(): Promise<void> {
    if (!this.enabled() || this.stopped) {
      return Promise.resolve();
    }
    return (this.running ??= this.process()
      .catch(() => {
        this.logger.error(
          '푸시 작업 처리 실패. DB 대기 기록을 다음 주기에 확인합니다.',
        );
      })
      .finally(() => {
        this.running = undefined;
      }));
  }
  private enabled() {
    return this.config.get('PUSH_DELIVERY_MODE', { infer: true }) === 'expo';
  }

  private async recover() {
    // 외부 전송 중 프로세스가 종료된 작업은 접수 여부가 불명확하다.
    await this.prisma.$transaction(async (tx) => {
      const lost = await tx.pushDelivery.findMany({
        where: { status: Status.SENDING, lockedUntil: { lt: new Date() } },
        take: 100,
      });
      for (const job of lost) {
        const updated = await tx.pushDelivery.updateMany({
          where: { id: job.id, status: Status.SENDING, leaseId: job.leaseId },
          data: {
            status: Status.UNKNOWN,
            reason: 'SEND_LEASE_EXPIRED',
            leaseId: null,
            lockedUntil: null,
          },
        });
        if (updated.count && job.leaseId) {
          await tx.pushDeliveryResult.updateMany({
            where: { id: job.leaseId, outcome: 'REQUESTED' },
            data: {
              outcome: 'UNKNOWN',
              errorCode: 'SEND_LEASE_EXPIRED',
              finishedAt: new Date(),
            },
          });
        }
      }
      await tx.pushDelivery.updateMany({
        where: { status: Status.CHECKING, lockedUntil: { lt: new Date() } },
        data: { status: Status.RECEIPT, leaseId: null, lockedUntil: null },
      });
      await tx.pushDeliveryResult.updateMany({
        where: {
          phase: 'RECEIPT',
          outcome: 'REQUESTED',
          createDate: { lt: new Date(Date.now() - 30_000) },
        },
        data: {
          outcome: 'UNKNOWN',
          errorCode: 'RECEIPT_LEASE_EXPIRED',
          finishedAt: new Date(),
        },
      });
    });
  }

  private async claim(): Promise<PushDelivery | null> {
    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM push_deliveries
        WHERE status IN ('PENDING','RECEIPT') AND next_attempt_at <= clock_timestamp()
        ORDER BY next_attempt_at, create_date, id FOR UPDATE SKIP LOCKED LIMIT 1
      `;
      if (!row) {
        return null;
      }
      const before = await tx.pushDelivery.findUniqueOrThrow({
        where: { id: row.id },
      });
      const leaseId = randomUUID();
      const job = await tx.pushDelivery.update({
        where: { id: row.id },
        data: {
          status:
            before.status === Status.PENDING ? Status.SENDING : Status.CHECKING,
          leaseId,
          lockedUntil: new Date(Date.now() + 30_000),
          ...(before.status === Status.PENDING
            ? { attempts: { increment: 1 } }
            : {}),
        },
      });
      await tx.pushDeliveryResult.create({
        data: {
          id: leaseId,
          deliveryId: job.id,
          phase: job.status === Status.SENDING ? 'SEND' : 'RECEIPT',
          outcome: 'REQUESTED',
        },
      });
      return job;
    });
  }

  private async process() {
    await this.recover();
    for (let i = 0; i < 20 && !this.stopped && this.enabled(); i++) {
      const job = await this.claim();
      if (!job) {
        return;
      }
      if (job.status === Status.CHECKING) {
        if (
          !job.receiptId ||
          !job.receiptDeadline ||
          job.receiptDeadline <= new Date()
        ) {
          await this.finish(job, Status.UNKNOWN, 'RECEIPT_EXPIRED');
        } else {
          await this.handle(job, await this.provider.receipt(job.receiptId));
        }
        continue;
      }
      if (job.expiresAt <= new Date()) {
        await this.finish(job, Status.SKIPPED, 'EXPIRED');
        continue;
      }
      const device = await this.prisma.pushInstallation.findUnique({
        where: { id: job.installationId },
        include: { refreshToken: true },
      });
      if (
        !device?.isActive ||
        !device.expoPushToken ||
        device.version !== job.installationVersion ||
        device.userId !== job.userId ||
        device.projectId !==
          this.config.get('EXPO_PROJECT_ID', { infer: true })?.toLowerCase() ||
        device.refreshToken.userId !== job.userId ||
        device.refreshToken.revokedAt ||
        device.refreshToken.expiresAt <= new Date()
      ) {
        await this.finish(
          job,
          Status.SKIPPED,
          'INSTALLATION_OR_SESSION_INACTIVE',
        );
        continue;
      }
      const decision = await this.settings.getPushDecision(job.userId);
      if (!decision.allowed) {
        await this.finish(job, Status.SKIPPED, decision.reason);
        continue;
      }
      const notification = await this.prisma.notification.findUniqueOrThrow({
        where: { id: job.notificationId },
      });
      if (
        notification.userId !== job.userId ||
        !['ORDER', 'PRICE'].includes(notification.type)
      ) {
        await this.finish(job, Status.SKIPPED, 'NOT_TARGET_NOTIFICATION');
        continue;
      }
      const payload = notification.payload as Record<string, unknown>;
      const result = await this.provider.send({
        to: device.expoPushToken,
        title:
          notification.type === 'ORDER' ? '주문 체결 알림' : '목표가 도달 알림',
        body: notification.content,
        sound: 'default',
        channelId: 'motu-trading',
        ttl: Math.max(
          1,
          Math.floor((job.expiresAt.getTime() - Date.now()) / 1000),
        ),
        data: {
          notificationId: notification.id,
          type: notification.type,
          stockId: payload.stockId,
        },
      });
      await this.handle(job, result);
    }
  }

  private async handle(job: PushDelivery, result: PushProviderResult) {
    const receipt = job.status === Status.CHECKING;
    if (receipt && result.kind === 'error') {
      // receipt 자체의 오류는 확정된 전달 결과다. 조회 통신 장애만 재조회한다.
      const retry = result.code === 'RECEIPT_NETWORK_ERROR';
      await this.finish(
        job,
        retry ? Status.RECEIPT : Status.FAILED,
        result.code,
        retry ? { nextAttemptAt: new Date(Date.now() + 15 * 60_000) } : {},
        result.deactivate === true,
      );
      return;
    }
    if (result.kind === 'ticket') {
      await this.finish(job, Status.RECEIPT, 'TICKET_ACCEPTED', {
        receiptId: result.receiptId,
        receiptDeadline: new Date(Date.now() + 23 * 3600_000),
        nextAttemptAt: new Date(Date.now() + 15 * 60_000),
      });
    } else if (result.kind === 'accepted') {
      await this.finish(job, Status.ACCEPTED, 'PROVIDER_ACCEPTED');
    } else if (result.kind === 'pending') {
      await this.finish(job, Status.RECEIPT, 'RECEIPT_PENDING', {
        nextAttemptAt: new Date(Date.now() + 15 * 60_000),
      });
    } else if (result.kind === 'error') {
      const retry =
        result.retryable && job.attempts < 5 && job.expiresAt > new Date();
      await this.finish(
        job,
        retry ? Status.PENDING : Status.FAILED,
        result.code,
        {
          nextAttemptAt: new Date(
            Date.now() + Math.min(60_000, 5000 * 2 ** job.attempts),
          ),
        },
        result.deactivate === true,
      );
    } else {
      await this.finish(job, Status.UNKNOWN, result.code);
    }
  }

  private async finish(
    job: PushDelivery,
    status: Status,
    reason: string,
    extra: Prisma.PushDeliveryUpdateManyMutationInput = {},
    deactivate = false,
  ) {
    // 결과 저장만 재시도한다. 외부 전송을 다시 실행하지 않는다.
    for (let retry = 0; ; retry++) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.pushDelivery.updateMany({
            where: { id: job.id, leaseId: job.leaseId, status: job.status },
            data: {
              ...extra,
              status,
              reason,
              leaseId: null,
              lockedUntil: null,
            },
          });
          if (!updated.count) {
            return;
          }
          await tx.pushDeliveryResult.update({
            where: { id: job.leaseId! },
            data: {
              outcome: status,
              errorCode: reason,
              receiptId:
                typeof extra.receiptId === 'string'
                  ? extra.receiptId
                  : job.receiptId,
              finishedAt: new Date(),
            },
          });
          if (deactivate) {
            await tx.pushInstallation.updateMany({
              where: {
                id: job.installationId,
                version: job.installationVersion,
                userId: job.userId,
              },
              data: {
                isActive: false,
                expoPushToken: null,
                version: { increment: 1 },
              },
            });
          }
        });
        return;
      } catch {
        if (retry >= 2) {
          throw new Error('푸시 결과 저장 실패');
        }
      }
    }
  }
}
