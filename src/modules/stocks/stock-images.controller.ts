import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator.js';
import { Roles } from '../../common/auth/roles.decorator.js';
import { ParseIdPipe } from '../../common/pipes/parse-id.pipe.js';
import { Role } from '../../generated/prisma/client.js';
import { StockImageFile, StockImagesService } from './stock-images.service.js';

const toStream = (file: StockImageFile) =>
  new StreamableFile(file.body, {
    type: file.contentType,
    length: file.body.length,
    disposition: 'inline',
  });

/** 관리자가 바꾼 상품 대표 이미지. 회원 화면은 공개 상품만, 관리자 화면은 노출 상태와 관계없이 제공한다. */
@ApiTags('Stocks')
@Controller('stocks')
export class StockImagesController {
  constructor(private readonly stockImages: StockImagesService) {}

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
    return toStream(await this.stockImages.getPublicMainImage(stockId));
  }
}

@ApiTags('Admin - Stocks')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/stocks')
export class AdminStockImagesController {
  constructor(private readonly stockImages: StockImagesService) {}

  @Get(':stockId/main-image')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary: '상품 대표 이미지 (관리자)',
    description:
      '비공개 상품도 지금 대표 이미지(관리자가 바꾼 이미지 또는 상장 신청 이미지)를 내려준다. 상세의 mainImageAdminPath가 있을 때 토큰을 붙여 받는다. 외부 URL 이미지는 404다.',
  })
  @ApiProduces('image/png', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ description: 'FILE_NOT_FOUND' })
  async mainImage(@Param('stockId', ParseIdPipe) stockId: number) {
    return toStream(await this.stockImages.getAdminMainImage(stockId));
  }
}
