import { Controller, Get, NotFoundException, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/auth/public.decorator.js';
import { QaService } from './qa.service.js';

/**
 * QA 전용 페이지. 키가 없거나 틀리면 페이지가 없는 것처럼 404를 준다.
 * 응답이 HTML이라 공통 응답 형식으로 감싸지 않도록 @Res로 직접 보낸다.
 */
@ApiExcludeController()
@Public()
@Controller('qa')
export class QaController {
  constructor(private readonly qaService: QaService) {}

  @Get('sms')
  sms(@Query('key') key: unknown, @Res() res: Response): void {
    if (!this.qaService.canView(key)) {
      throw new NotFoundException();
    }
    res
      .status(200)
      .set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'",
      })
      .type('html')
      .send(this.qaService.renderSmsPage());
  }
}
