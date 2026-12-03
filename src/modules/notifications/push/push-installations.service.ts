import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { EnvironmentVariables } from '../../../config/env.validation.js';
import { UserStatus } from '../../../generated/prisma/client.js';
import { RegisterPushInstallationReqDto } from '../dto/req/register-push-installation-req.dto.js';
import { PushInstallationResDto } from '../dto/res/push-installation-res.dto.js';
import { PushErrors } from './push.errors.js';

@Injectable()
export class PushInstallationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async register(
    userId: number,
    id: string,
    dto: RegisterPushInstallationReqDto,
  ): Promise<PushInstallationResDto> {
    const projectId = this.config
      .get('EXPO_PROJECT_ID', { infer: true })
      ?.toLowerCase();
    if (!projectId) {
      throw new BusinessException(PushErrors.NOT_CONFIGURED);
    }
    if (projectId.toLowerCase() !== dto.projectId.toLowerCase()) {
      throw new BusinessException(PushErrors.PROJECT_MISMATCH);
    }
    return this.prisma.$transaction(async (tx) => {
      // 낮은 빈도의 등록은 공통 잠금 후 회원·기기 순서로 처리해 토큰 이동 경합을 막는다.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(138001::bigint)`;
      await tx.$queryRaw`SELECT user_id FROM users WHERE user_id=${userId} FOR NO KEY UPDATE`;
      const session = await tx.refreshToken.findFirst({
        where: {
          userId,
          tokenHash: createHash('sha256')
            .update(dto.refreshToken)
            .digest('hex'),
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { userStatus: UserStatus.ACTIVE, isDeleted: false },
        },
      });
      if (!session) {
        throw new BusinessException(PushErrors.INVALID_SESSION);
      }
      const existing = await tx.pushInstallation.findUnique({ where: { id } });
      if (existing?.isActive && existing.userId !== userId) {
        throw new BusinessException(PushErrors.IN_USE);
      }
      // 같은 토큰의 이전 설치를 해제한다. 늦은 발송 결과는 버전 조건으로 새 등록을 해제하지 못한다.
      await tx.pushInstallation.updateMany({
        where: { expoPushToken: dto.expoPushToken, id: { not: id } },
        data: {
          expoPushToken: null,
          isActive: false,
          version: { increment: 1 },
        },
      });
      const same =
        existing?.userId === userId &&
        existing.refreshTokenId === session.id &&
        existing.expoPushToken === dto.expoPushToken &&
        existing.platform === dto.platform &&
        existing.isActive;
      const item = await tx.pushInstallation.upsert({
        where: { id },
        create: {
          id,
          userId,
          refreshTokenId: session.id,
          projectId,
          expoPushToken: dto.expoPushToken,
          platform: dto.platform,
        },
        update: {
          userId,
          refreshTokenId: session.id,
          projectId,
          expoPushToken: dto.expoPushToken,
          platform: dto.platform,
          isActive: true,
          ...(same ? {} : { version: { increment: 1 } }),
        },
      });
      return {
        installationId: id,
        isActive: item.isActive,
        version: item.version,
      };
    });
  }

  async remove(userId: number, id: string): Promise<void> {
    const result = await this.prisma.pushInstallation.updateMany({
      where: { id, userId },
      data: { isActive: false, expoPushToken: null, version: { increment: 1 } },
    });
    if (!result.count) {
      throw new BusinessException(PushErrors.NOT_FOUND);
    }
  }
}
