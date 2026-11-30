import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ParseIdPipe } from '../../common/pipes/parse-id.pipe.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AttachmentPurpose } from '../../generated/prisma/client.js';
import { FileErrors } from '../files/files.errors.js';
import { FilesService } from '../files/files.service.js';

/** 관리자가 바꾼 상품 대표 이미지. 상장 신청 이미지와 같이 공개 상품만 제공한다. */
@ApiTags('Stocks')
@Controller('stocks')
export class StockImagesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  @Public()
  @Get(':stockId/main-image')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary: '관리자가 바꾼 상품 대표 이미지',
    description:
      '상품의 mainImageUrl이 이 경로일 때 쓴다. 공개된 상품만 제공한다. 주소의 v 값은 이미지가 바뀌면 달라진다.',
  })
  @ApiProduces('image/png', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ description: 'FILE_NOT_FOUND' })
  async mainImage(@Param('stockId', ParseIdPipe) stockId: number) {
    const stock = await this.prisma.stock.findFirst({
      where: {
        id: stockId,
        isDeleted: false,
        isPublic: true,
        mainImageCollectionId: { not: null },
      },
      select: { mainImageCollection: { select: { id: true, userId: true } } },
    });
    const collection = stock?.mainImageCollection;
    if (!collection) throw new BusinessException(FileErrors.NOT_FOUND);
    const saved = await this.files.getSavedCollection(
      collection.userId,
      collection.id,
    );
    const image = saved.attachments[0];
    if (!image?.contentType?.startsWith('image/'))
      throw new BusinessException(FileErrors.NOT_FOUND);
    const file = await this.files.download(
      collection.userId,
      collection.id,
      image.id,
      AttachmentPurpose.MAIN_IMAGE,
    );
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.body.length,
      disposition: 'inline',
    });
  }
}
