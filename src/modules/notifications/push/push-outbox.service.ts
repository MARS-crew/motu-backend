import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../../config/env.validation.js';
import { Notification, Prisma } from '../../../generated/prisma/client.js';

@Injectable()
export class PushOutboxService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async enqueue(
    tx: Prisma.TransactionClient,
    notification: Notification,
  ): Promise<void> {
    if (
      this.config.get('PUSH_DELIVERY_MODE', { infer: true }) !== 'expo' ||
      !['ORDER', 'PRICE'].includes(notification.type)
    ) {
      return;
    }
    const now = new Date();
    const expiresAt = new Date(notification.createDate.getTime() + 15 * 60_000);
    if (expiresAt <= now) {
      return;
    }
    const devices = await tx.pushInstallation.findMany({
      where: {
        userId: notification.userId,
        isActive: true,
        projectId: this.config
          .get('EXPO_PROJECT_ID', { infer: true })
          ?.toLowerCase(),
        refreshToken: { revokedAt: null, expiresAt: { gt: now } },
      },
    });
    await tx.pushDelivery.createMany({
      data: devices.map((device) => ({
        id: randomUUID(),
        notificationId: notification.id,
        installationId: device.id,
        installationVersion: device.version,
        userId: notification.userId,
        expiresAt,
      })),
      skipDuplicates: true,
    });
  }
}
