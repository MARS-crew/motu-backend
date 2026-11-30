import { Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  AttachmentPurpose,
  ListingApplicationStatus,
} from '../../generated/prisma/client.js';
import { FileErrors } from '../files/files.errors.js';
import { FilesService } from '../files/files.service.js';

/** 상장 신청에서 올린 대표 이미지 경로 (상장 신청 모듈이 제공) */
const LISTING_IMAGE_PREFIX = '/api/stocks/listing-images/';

/** 서버에 저장된 대표 이미지면 관리자 화면에서 받을 경로. 외부 URL이면 null */
export const mainImageAdminPathOf = (stockId: number, mainImageUrl: string) =>
  mainImageUrl.startsWith('/api/')
    ? `/api/admin/stocks/${stockId}/main-image`
    : null;

export interface StockImageFile {
  body: Buffer;
  contentType: string;
}

/** 상품 대표 이미지 파일을 찾는다. 관리자가 바꾼 이미지와 상장 신청 이미지를 다룬다. */
@Injectable()
export class StockImagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  /** 회원 화면: 공개 상품의 관리자가 바꾼 대표 이미지 */
  async getPublicMainImage(stockId: number): Promise<StockImageFile> {
    const stock = await this.prisma.stock.findFirst({
      where: { id: stockId, isDeleted: false, isPublic: true },
      select: { mainImageCollection: { select: { id: true, userId: true } } },
    });
    const collection = stock?.mainImageCollection;
    if (!collection) throw new BusinessException(FileErrors.NOT_FOUND);
    return this.download(collection.userId, collection.id);
  }

  /** 관리자 화면: 노출 상태와 관계없이 지금 대표 이미지 (관리자가 바꾼 이미지 또는 상장 신청 이미지) */
  async getAdminMainImage(stockId: number): Promise<StockImageFile> {
    const stock = await this.prisma.stock.findFirst({
      where: { id: stockId, isDeleted: false },
      select: {
        mainImageUrl: true,
        mainImageCollection: { select: { id: true, userId: true } },
      },
    });
    if (!stock) throw new BusinessException(FileErrors.NOT_FOUND);
    if (stock.mainImageCollection) {
      const { userId, id } = stock.mainImageCollection;
      return this.download(userId, id);
    }
    if (!stock.mainImageUrl.startsWith(LISTING_IMAGE_PREFIX)) {
      throw new BusinessException(FileErrors.NOT_FOUND);
    }
    const application = await this.prisma.listingApplication.findFirst({
      where: {
        stockId,
        deletedDate: null,
        status: ListingApplicationStatus.APPROVED,
      },
      select: { userId: true, draftData: true },
    });
    const collectionId = (
      application?.draftData as { mainImageCollectionId?: unknown } | undefined
    )?.mainImageCollectionId;
    if (!application || typeof collectionId !== 'string') {
      throw new BusinessException(FileErrors.NOT_FOUND);
    }
    return this.download(application.userId, collectionId);
  }

  /** 저장된 대표 이미지 묶음의 첫 이미지. 다른 용도의 묶음이면 내려주지 않는다. */
  private async download(
    userId: number,
    collectionId: string,
  ): Promise<StockImageFile> {
    const saved = await this.files.getSavedCollection(userId, collectionId);
    const image = saved.attachments[0];
    if (
      saved.purpose !== AttachmentPurpose.MAIN_IMAGE ||
      !image?.contentType?.startsWith('image/')
    ) {
      throw new BusinessException(FileErrors.NOT_FOUND);
    }
    const file = await this.files.download(
      userId,
      collectionId,
      image.id,
      AttachmentPurpose.MAIN_IMAGE,
    );
    return { body: file.body, contentType: file.contentType };
  }
}
