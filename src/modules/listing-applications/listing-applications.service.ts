import type { ListingApprovalResDto } from './dto/res/listing-review-res.dto.js';
import { Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  AttachmentPurpose,
  ListingApplicationStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import type { ListingApplication } from '../../generated/prisma/client.js';
import { FilesService } from '../files/files.service.js';
import type { SaveListingDraftReqDto } from './dto/req/save-listing-draft-req.dto.js';
import type { ListingDraftDataReqDto } from './dto/req/listing-draft-data-req.dto.js';
import {
  LISTING_DRAFT_LIFETIME_MS,
  LISTING_DRAFT_WARNING_MS,
  LISTING_STATUS_LABELS,
  MAX_LISTING_DRAFTS,
} from './listing-applications.constants.js';
import { ListingApplicationErrors as Errors } from './listing-applications.errors.js';
import { normalizeListingUrl } from './listing-applications.validation.js';
import { ListingStepValidationService } from './listing-step-validation.service.js';
import type { SaveListingStepReqDto } from './dto/req/save-listing-step-req.dto.js';
import type { GetListingApplicationsReqDto } from './dto/req/get-listing-applications-req.dto.js';
import type { ListingApplicationsResDto } from './dto/res/listing-application-res.dto.js';
import { LISTING_STEP_FIELDS } from './listing-steps.validation.js';

@Injectable()
export class ListingApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly steps: ListingStepValidationService,
  ) {}

  async create(userId: number, dto: SaveListingDraftReqDto) {
    await this.checkAttachments(userId, dto.data);
    return this.withUserLock(userId, async (tx, now) => {
      const count = await tx.listingApplication.count({
        where: this.activeDrafts(userId, now),
      });
      if (count >= MAX_LISTING_DRAFTS)
        throw new BusinessException(Errors.LIMIT);
      const data = this.mergeData({}, dto.data);
      const normalizedOfficialUrl = normalizeListingUrl(
        data.officialUrl as string | null | undefined,
      );
      await this.releaseExpiredUrl(tx, normalizedOfficialUrl, now);
      const item = await tx.listingApplication.create({
        data: {
          userId,
          currentStep: dto.currentStep ?? 1,
          draftData: data,
          serviceName: (data.serviceName as string | null | undefined) ?? null,
          officialUrl: (data.officialUrl as string | null | undefined) ?? null,
          normalizedOfficialUrl,
          lastSavedAt: now,
          expiresAt: new Date(now.getTime() + LISTING_DRAFT_LIFETIME_MS),
        },
      });
      return this.detail(item, now);
    });
  }

  list(userId: number, limit: number) {
    return this.withUserLock(userId, async (tx, now) => {
      const where = this.activeDrafts(userId, now);
      const totalCount = await tx.listingApplication.count({ where });
      const items = await tx.listingApplication.findMany({
        where,
        orderBy: [{ lastSavedAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return {
        items: items.map((item) => this.summary(item, now)),
        totalCount,
        maxCount: MAX_LISTING_DRAFTS,
        canCreate: totalCount < MAX_LISTING_DRAFTS,
      };
    });
  }

  get(userId: number, id: number) {
    return this.withUserLock(userId, async (tx, now) =>
      this.detail(await this.findDraft(tx, userId, id, now), now),
    );
  }

  async save(userId: number, id: number, dto: SaveListingDraftReqDto) {
    await this.checkAttachments(userId, dto.data);
    return this.withUserLock(userId, async (tx, now) => {
      const current = await this.findDraft(tx, userId, id, now);
      const data = this.mergeData(
        current.draftData as Prisma.InputJsonObject,
        dto.data,
      );
      const normalizedOfficialUrl = normalizeListingUrl(
        data.officialUrl as string | null | undefined,
      );
      await this.releaseExpiredUrl(tx, normalizedOfficialUrl, now);
      const updated = await tx.listingApplication.updateMany({
        where: { ...this.activeDrafts(userId, now), id },
        data: {
          currentStep: dto.currentStep ?? current.currentStep,
          draftData: data,
          serviceName: (data.serviceName as string | null | undefined) ?? null,
          officialUrl: (data.officialUrl as string | null | undefined) ?? null,
          normalizedOfficialUrl,
          lastSavedAt: now,
          expiresAt: new Date(now.getTime() + LISTING_DRAFT_LIFETIME_MS),
        },
      });
      if (updated.count !== 1) throw new BusinessException(Errors.EXPIRED);
      return this.detail(
        await tx.listingApplication.findUniqueOrThrow({ where: { id } }),
        now,
      );
    });
  }

  saveStep(
    userId: number,
    id: number,
    step: number,
    dto: SaveListingStepReqDto,
  ) {
    const allowed = LISTING_STEP_FIELDS[step];
    if (!allowed) throw new BusinessException(Errors.INVALID_STEP);
    const unrelated = Object.entries(dto.data)
      .filter(([, value]) => value !== undefined)
      .map(([field]) => field)
      .filter(
        (field) => !allowed.includes(field as keyof ListingDraftDataReqDto),
      );
    if (unrelated.length)
      throw new BusinessException(Errors.STEP_VALIDATION, undefined, {
        step,
        fields: unrelated.map((field) => ({
          field,
          message: '현재 단계의 입력 항목만 전달해 주세요.',
        })),
      });
    return this.withUserLock(userId, async (tx, now) => {
      const current = await this.findDraft(tx, userId, id, now);
      const merged = this.mergeData(
        current.draftData as Prisma.InputJsonObject,
        dto.data,
      );
      const issues = await this.steps.validate(
        userId,
        step,
        merged as ListingDraftDataReqDto,
        now,
        tx,
      );
      if (issues.length)
        throw new BusinessException(Errors.STEP_VALIDATION, undefined, {
          step,
          fields: issues,
        });
      const normalizedOfficialUrl = normalizeListingUrl(
        merged.officialUrl as string | null | undefined,
      );
      await this.releaseExpiredUrl(tx, normalizedOfficialUrl, now);
      const result = await tx.listingApplication.updateMany({
        where: { ...this.activeDrafts(userId, now), id },
        data: {
          draftData: merged,
          currentStep: step,
          lastSavedAt: now,
          expiresAt: new Date(now.getTime() + LISTING_DRAFT_LIFETIME_MS),
          serviceName:
            (merged.serviceName as string | null | undefined) ?? null,
          officialUrl:
            (merged.officialUrl as string | null | undefined) ?? null,
          normalizedOfficialUrl,
        },
      });
      if (result.count !== 1) throw new BusinessException(Errors.EXPIRED);
      return {
        ...this.detail(
          await tx.listingApplication.findUniqueOrThrow({ where: { id } }),
          now,
        ),
        validatedStep: step,
      };
    });
  }

  listApplications(
    userId: number,
    { cursor, size, status }: GetListingApplicationsReqDto,
  ): Promise<ListingApplicationsResDto> {
    const afterId =
      cursor === undefined ? undefined : this.applicationCursorId(cursor);
    return this.withUserLock(userId, async (tx) => {
      const rows = await tx.listingApplication.findMany({
        where: {
          userId,
          deletedDate: null,
          ...(status && { status }),
          ...(afterId !== undefined && { id: { lt: afterId } }),
        },
        orderBy: { id: 'desc' },
        take: size + 1,
        select: {
          id: true,
          status: true,
          serviceName: true,
          applicationNumber: true,
          submittedAt: true,
          currentStep: true,
          lastSavedAt: true,
        },
      });
      const page = rows.slice(0, size);
      return {
        items: page.map((item) => ({
          ...item,
          statusLabel: LISTING_STATUS_LABELS[item.status],
        })),
        nextCursor:
          rows.length > size
            ? Buffer.from(String(page[page.length - 1].id)).toString(
                'base64url',
              )
            : null,
      };
    });
  }

  private applicationCursorId(cursor: string) {
    const value = Buffer.from(cursor, 'base64url').toString('utf8');
    const id = Number(value);
    if (
      !/^[1-9]\d{0,9}$/.test(value) ||
      id > 2147483647 ||
      Buffer.from(value).toString('base64url') !== cursor
    ) {
      throw new BusinessException(Errors.INVALID_CURSOR);
    }
    return id;
  }

  async getApplication(userId: number, id: number) {
    const item = await this.withUserLock(userId, (tx) =>
      this.findOwnedApplication(tx, userId, id),
    );
    const now = new Date();
    const state = this.applicationStatus(item, now);
    if (state.status === ListingApplicationStatus.EXPIRED)
      throw new BusinessException(Errors.EXPIRED);
    const data = item.draftData as ListingDraftDataReqDto;
    return {
      ...state,
      data,
      attachments: await this.steps.getAttachments(userId, data),
      currentStep: item.currentStep,
      lastSavedAt: item.lastSavedAt,
      createDate: item.createDate,
      modifiedDate: item.modifiedDate,
    };
  }

  getApplicationStatus(userId: number, id: number) {
    return this.withUserLock(userId, async (tx, now) =>
      this.applicationStatus(
        await this.findOwnedApplication(tx, userId, id),
        now,
      ),
    );
  }

  private async findOwnedApplication(
    tx: Prisma.TransactionClient,
    userId: number,
    id: number,
  ) {
    const item = await tx.listingApplication.findFirst({
      where: { id, userId, deletedDate: null },
    });
    if (!item) throw new BusinessException(Errors.NOT_FOUND);
    return item;
  }

  private applicationStatus(item: ListingApplication, now: Date) {
    const status =
      item.status === ListingApplicationStatus.DRAFT && item.expiresAt <= now
        ? ListingApplicationStatus.EXPIRED
        : item.status;
    return {
      id: item.id,
      status,
      statusLabel: LISTING_STATUS_LABELS[status],
      applicationNumber: item.applicationNumber,
      submittedAt: item.submittedAt ?? null,
      stockId: item.stockId ?? null,
      approval:
        (item.approvalData as unknown as ListingApprovalResDto | null) ?? null,
      reviewComment: item.reviewComment ?? null,
      revisionDeadline: item.revisionDeadline ?? null,
      isEditable: status === ListingApplicationStatus.DRAFT,
      expiresAt:
        status === ListingApplicationStatus.DRAFT ||
        status === ListingApplicationStatus.EXPIRED
          ? item.expiresAt
          : null,
    };
  }

  remove(userId: number, id: number) {
    return this.withUserLock(userId, async (tx, now) => {
      await this.findDraft(tx, userId, id, now);
      const result = await tx.listingApplication.updateMany({
        where: { ...this.activeDrafts(userId, now), id },
        data: { deletedDate: now },
      });
      if (result.count !== 1) throw new BusinessException(Errors.EXPIRED);
    });
  }

  /** 다중 인스턴스에서 중복 실행해도 안전하다. 객체 저장소 파일은 직접 삭제하지 않는다. */
  async expireDueDrafts(now = new Date()) {
    const result = await this.prisma.listingApplication.updateMany({
      where: {
        status: ListingApplicationStatus.DRAFT,
        deletedDate: null,
        expiresAt: { lte: now },
      },
      data: { status: ListingApplicationStatus.EXPIRED },
    });
    return result.count;
  }

  private activeDrafts(
    userId: number,
    now: Date,
  ): Prisma.ListingApplicationWhereInput {
    return {
      userId,
      status: ListingApplicationStatus.DRAFT,
      deletedDate: null,
      expiresAt: { gt: now },
    };
  }

  private async findDraft(
    tx: Prisma.TransactionClient,
    userId: number,
    id: number,
    now: Date,
  ) {
    const item = await tx.listingApplication.findFirst({
      where: { id, userId, deletedDate: null },
    });
    if (!item) throw new BusinessException(Errors.NOT_FOUND);
    if (
      item.status === ListingApplicationStatus.EXPIRED ||
      (item.status === ListingApplicationStatus.DRAFT && item.expiresAt <= now)
    )
      throw new BusinessException(Errors.EXPIRED);
    if (item.status !== ListingApplicationStatus.DRAFT)
      throw new BusinessException(Errors.NOT_DRAFT);
    return item;
  }

  private async releaseExpiredUrl(
    tx: Prisma.TransactionClient,
    url: string | null,
    now: Date,
  ) {
    if (url)
      await tx.listingApplication.updateMany({
        where: {
          normalizedOfficialUrl: url,
          status: ListingApplicationStatus.DRAFT,
          deletedDate: null,
          expiresAt: { lte: now },
        },
        data: { status: ListingApplicationStatus.EXPIRED },
      });
  }

  private async withUserLock<T>(
    userId: number,
    action: (tx: Prisma.TransactionClient, now: Date) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            // 같은 계정의 생성·수정·삭제를 직렬화해 5건 초과를 방지한다.
            const users = await tx.$queryRaw<
              { user_id: number }[]
            >`SELECT user_id FROM users WHERE user_id = ${userId} FOR NO KEY UPDATE`;
            if (!users.length) throw new BusinessException(Errors.NOT_FOUND);
            const now = new Date();
            await tx.listingApplication.updateMany({
              where: {
                userId,
                status: ListingApplicationStatus.DRAFT,
                deletedDate: null,
                expiresAt: { lte: now },
              },
              data: { status: ListingApplicationStatus.EXPIRED },
            });
            return action(tx, now);
          },
          { timeout: 10000 },
        );
      } catch (error) {
        const failure = error as { code?: string; meta?: { code?: string } };
        // 생성·수정에서 설정하는 유일한 UNIQUE 값은 진행 중 공식 URL이다.
        if (failure?.code === 'P2002')
          throw new BusinessException(Errors.DUPLICATE_URL);
        if (
          failure?.code !== 'P2034' &&
          !(failure?.code === 'P2010' && failure.meta?.code === '40P01')
        )
          throw error;
        if (attempt === 2) throw new BusinessException(Errors.CONFLICT);
      }
    }
    throw new BusinessException(Errors.CONFLICT);
  }

  private mergeData(
    current: Prisma.InputJsonObject,
    patch?: ListingDraftDataReqDto,
  ): Prisma.InputJsonObject {
    const normalized = Object.fromEntries(
      Object.entries(patch ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [
          key,
          typeof value === 'string' ? value.trim() || null : value,
        ]),
    );
    return { ...current, ...normalized };
  }

  private async checkAttachments(
    userId: number,
    data?: ListingDraftDataReqDto,
  ) {
    for (const [id, purpose] of [
      [data?.logoCollectionId, AttachmentPurpose.LOGO],
      [data?.mainImageCollectionId, AttachmentPurpose.MAIN_IMAGE],
      [data?.evidenceCollectionId, AttachmentPurpose.EVIDENCE],
    ] as const) {
      if (!id) continue;
      const collection = await this.files.getSavedCollection(userId, id);
      if (collection.purpose !== purpose)
        throw new BusinessException(Errors.ATTACHMENT);
    }
  }

  private summary(item: ListingApplication, now: Date) {
    return {
      id: item.id,
      status: item.status,
      serviceName: item.serviceName,
      currentStep: item.currentStep,
      lastSavedAt: item.lastSavedAt,
      expiresAt: item.expiresAt,
      expiresSoon:
        item.expiresAt.getTime() - now.getTime() <= LISTING_DRAFT_WARNING_MS,
    };
  }

  private detail(item: ListingApplication, now: Date) {
    return {
      ...this.summary(item, now),
      data: item.draftData as ListingDraftDataReqDto,
      applicationNumber: item.applicationNumber,
    };
  }
}
