import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AttachmentPurpose } from '../../generated/prisma/client.js';
import { FilesService } from '../files/files.service.js';
import { StockImagesService } from './stock-images.service.js';

describe('StockImagesService', () => {
  const stock = { findFirst: vi.fn() };
  const listingApplication = { findFirst: vi.fn() };
  const prisma = { stock, listingApplication } as unknown as PrismaService;
  const files = { getSavedCollection: vi.fn(), download: vi.fn() };
  const service = new StockImagesService(
    prisma,
    files as unknown as FilesService,
  );

  const ADMIN_COLLECTION = { id: 'admin-col', userId: 1 };
  const savedOf = (overrides: Record<string, unknown> = {}) => ({
    id: 'col',
    purpose: AttachmentPurpose.MAIN_IMAGE,
    attachments: [{ id: 'img', contentType: 'image/png' }],
    ...overrides,
  });
  const body = Buffer.from('png');

  beforeEach(() => {
    vi.clearAllMocks();
    files.getSavedCollection.mockResolvedValue(savedOf());
    files.download.mockResolvedValue({ body, contentType: 'image/png' });
  });

  describe('getPublicMainImage', () => {
    it('공개 상품의 관리자가 바꾼 이미지만 찾는다', async () => {
      stock.findFirst.mockResolvedValue({
        mainImageCollection: ADMIN_COLLECTION,
      });

      await expect(service.getPublicMainImage(18)).resolves.toEqual({
        body,
        contentType: 'image/png',
      });
      expect(stock.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 18, isDeleted: false, isPublic: true },
        }),
      );
      expect(files.download).toHaveBeenCalledWith(
        1,
        'admin-col',
        'img',
        AttachmentPurpose.MAIN_IMAGE,
      );
    });

    it('비공개이거나 바꾼 이미지가 없으면 FILE_NOT_FOUND', async () => {
      stock.findFirst.mockResolvedValue(null);

      await expect(service.getPublicMainImage(18)).rejects.toMatchObject({
        response: { code: 'FILE_NOT_FOUND' },
      });
    });
  });

  describe('getAdminMainImage', () => {
    it('노출 상태와 관계없이 관리자가 바꾼 이미지를 준다', async () => {
      stock.findFirst.mockResolvedValue({
        mainImageUrl: '/api/stocks/18/main-image?v=admin-co',
        mainImageCollection: ADMIN_COLLECTION,
      });

      await service.getAdminMainImage(18);

      expect(stock.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 18, isDeleted: false } }),
      );
      expect(files.getSavedCollection).toHaveBeenCalledWith(1, 'admin-col');
      expect(listingApplication.findFirst).not.toHaveBeenCalled();
    });

    it('바꾼 이미지가 없으면 승인된 상장 신청의 대표 이미지를 준다', async () => {
      stock.findFirst.mockResolvedValue({
        mainImageUrl: '/api/stocks/listing-images/3/main',
        mainImageCollection: null,
      });
      listingApplication.findFirst.mockResolvedValue({
        userId: 7,
        draftData: { mainImageCollectionId: 'listing-col' },
      });

      await service.getAdminMainImage(18);

      expect(files.getSavedCollection).toHaveBeenCalledWith(7, 'listing-col');
      expect(files.download).toHaveBeenCalledWith(
        7,
        'listing-col',
        'img',
        AttachmentPurpose.MAIN_IMAGE,
      );
    });

    it('외부 URL 이미지면 FILE_NOT_FOUND', async () => {
      stock.findFirst.mockResolvedValue({
        mainImageUrl: 'https://cdn.example.com/main.png',
        mainImageCollection: null,
      });

      await expect(service.getAdminMainImage(18)).rejects.toMatchObject({
        response: { code: 'FILE_NOT_FOUND' },
      });
      expect(listingApplication.findFirst).not.toHaveBeenCalled();
    });

    it('대표 이미지 용도가 아닌 묶음이면 내려주지 않는다', async () => {
      stock.findFirst.mockResolvedValue({
        mainImageUrl: '/api/stocks/listing-images/3/main',
        mainImageCollection: null,
      });
      listingApplication.findFirst.mockResolvedValue({
        userId: 7,
        draftData: { mainImageCollectionId: 'evidence-col' },
      });
      files.getSavedCollection.mockResolvedValue(
        savedOf({ purpose: AttachmentPurpose.EVIDENCE }),
      );

      await expect(service.getAdminMainImage(18)).rejects.toMatchObject({
        response: { code: 'FILE_NOT_FOUND' },
      });
      expect(files.download).not.toHaveBeenCalled();
    });
  });
});
