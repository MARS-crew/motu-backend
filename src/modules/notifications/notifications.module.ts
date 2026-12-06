import { Module } from '@nestjs/common';
import { PushInstallationsController } from './push/push-installations.controller.js';
import { PushInstallationsService } from './push/push-installations.service.js';
import { PushOutboxService } from './push/push-outbox.service.js';
import { ExpoPushClient } from './push/expo-push.client.js';
import { PushDispatcherService } from './push/push-dispatcher.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationSettingsController } from './notification-settings.controller.js';
import { NotificationSettingsService } from './notification-settings.service.js';

@Module({
  controllers: [
    NotificationsController,
    NotificationSettingsController,
    PushInstallationsController,
  ],
  providers: [
    NotificationsService,
    NotificationSettingsService,
    PushInstallationsService,
    PushOutboxService,
    ExpoPushClient,
    PushDispatcherService,
  ],
  exports: [NotificationsService, NotificationSettingsService],
})
export class NotificationsModule {}
