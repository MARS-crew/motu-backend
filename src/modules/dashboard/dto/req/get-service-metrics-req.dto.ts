import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, Matches } from 'class-validator';
import { INVALID_REQUEST_MESSAGE } from '../../../../common/constants/validation.constants.js';
import {
  SERVICE_METRICS_MAX_DAYS,
  ServiceMetricsUnit,
} from '../../dashboard.constants.js';

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FORMAT_MESSAGE = '조회 기간은 YYYY-MM-DD 형식으로 입력해 주세요.';

/** 서비스 주요 지표 (ADM-MON-03) */
export class GetServiceMetricsReqDto {
  @ApiProperty({
    description: `시작일 (YYYY-MM-DD, 한국 날짜, 포함). 종료일까지 최대 ${SERVICE_METRICS_MAX_DAYS}일`,
    example: '2026-09-01',
  })
  @IsDateString({ strict: true }, { message: DATE_FORMAT_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_FORMAT_MESSAGE })
  from: string;

  @ApiProperty({
    description: '종료일 (YYYY-MM-DD, 한국 날짜, 포함). 오늘까지',
    example: '2026-09-08',
  })
  @IsDateString({ strict: true }, { message: DATE_FORMAT_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_FORMAT_MESSAGE })
  to: string;

  @ApiPropertyOptional({
    description: '그래프 단위. DAY 일별, WEEK 주별(월요일 시작), MONTH 월별',
    enum: ServiceMetricsUnit,
    default: ServiceMetricsUnit.DAY,
  })
  @IsOptional()
  @IsEnum(ServiceMetricsUnit, { message: INVALID_REQUEST_MESSAGE })
  unit: ServiceMetricsUnit = ServiceMetricsUnit.DAY;
}
