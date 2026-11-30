import { ApiProperty } from '@nestjs/swagger';
import { ServiceMetricsUnit } from '../../dashboard.constants.js';

export class MetricsPeriodResDto {
  @ApiProperty({
    description: '시작일 (한국 날짜, 포함)',
    example: '2026-09-01',
  })
  from: string;

  @ApiProperty({
    description: '종료일 (한국 날짜, 포함)',
    example: '2026-09-08',
  })
  to: string;
}

export class RateMetricResDto {
  @ApiProperty({ description: '현재 기간 값', example: 12_480 })
  current: number;

  @ApiProperty({ description: '직전 기간 값', example: 12_223 })
  previous: number;

  @ApiProperty({
    description: '증감률 (%, 소수점 둘째 자리). 직전 기간 값이 0이면 null',
    example: 2.1,
    nullable: true,
    type: Number,
  })
  changeRate: number | null;
}

export class CountMetricResDto {
  @ApiProperty({ description: '현재 기간 값', example: 36 })
  current: number;

  @ApiProperty({ description: '직전 기간 값', example: 33 })
  previous: number;

  @ApiProperty({ description: '증감 건수 (현재 − 직전)', example: 3 })
  change: number;
}

export class ServiceMetricsSummaryResDto {
  @ApiProperty({
    type: RateMetricResDto,
    description: '전체 회원: 기간 마지막 날 끝 기준 일반 회원 수 (탈퇴 제외)',
  })
  userCount: RateMetricResDto;

  @ApiProperty({
    type: RateMetricResDto,
    description: '활성 회원: 기간 중 로그인하거나 로그인을 갱신한 일반 회원 수',
  })
  activeUserCount: RateMetricResDto;

  @ApiProperty({
    type: CountMetricResDto,
    description:
      '상장 상품: 기간 마지막 날까지 거래를 시작한 상품 수 (삭제 제외, 이후 종료돼도 포함)',
  })
  listedStockCount: CountMetricResDto;

  @ApiProperty({
    type: CountMetricResDto,
    description: '상장 신청: 기간 중 최종 제출된 신청 수',
  })
  listingApplicationCount: CountMetricResDto;
}

export class ServiceMetricsBucketResDto {
  @ApiProperty({
    description: '구간 시작일 (한국 날짜). 주별·월별 첫 구간은 조회 시작일',
    example: '2026-09-01',
  })
  from: string;

  @ApiProperty({
    description: '구간 종료일 (한국 날짜, 포함). 마지막 구간은 조회 종료일',
    example: '2026-09-01',
  })
  to: string;

  @ApiProperty({ description: '거래량 (주)', example: 42_000 })
  volume: number;

  @ApiProperty({ description: '거래대금 (P)', example: 245_000_000 })
  tradeAmount: number;
}

export class GetServiceMetricsResDto {
  @ApiProperty({ description: '그래프 단위', enum: ServiceMetricsUnit })
  unit: ServiceMetricsUnit;

  @ApiProperty({ type: MetricsPeriodResDto, description: '현재 기간' })
  period: MetricsPeriodResDto;

  @ApiProperty({
    type: MetricsPeriodResDto,
    description: '직전 동일 기간 (현재 기간 바로 앞, 같은 일수)',
  })
  previousPeriod: MetricsPeriodResDto;

  @ApiProperty({ type: ServiceMetricsSummaryResDto, description: '지표 카드' })
  summary: ServiceMetricsSummaryResDto;

  @ApiProperty({
    type: [ServiceMetricsBucketResDto],
    description: '현재 기간 그래프 구간 (오래된 순)',
  })
  buckets: ServiceMetricsBucketResDto[];

  @ApiProperty({
    type: [ServiceMetricsBucketResDto],
    description:
      '직전 기간 그래프 구간 (오래된 순). 순서대로 현재 구간과 짝을 짓는다. 주별·월별은 기간이 걸치는 주·달 수가 달라 개수가 다를 수 있다',
  })
  previousBuckets: ServiceMetricsBucketResDto[];
}
