import { ApiProperty } from '@nestjs/swagger';
import { AdminStockItemResDto } from './get-admin-stocks-res.dto.js';

export class AdminStockMetricsResDto {
  @ApiProperty({
    description: 'MAU (월간 활성 사용자 수). 없으면 null (화면에는 미등록)',
    example: 120_000,
    nullable: true,
    type: Number,
  })
  mau: number | null;

  @ApiProperty({
    description: '거래액. 없으면 null (화면에는 미등록)',
    example: 85_000_000,
    nullable: true,
    type: Number,
  })
  transactionVolume: number | null;

  @ApiProperty({
    description: '지표 기준일 (YYYY-MM-DD). 없으면 null',
    example: '2026-08-31',
    nullable: true,
    type: String,
  })
  baseDate: string | null;
}

export class GetAdminStockResDto extends AdminStockItemResDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: '확정 상장일(KST 날짜). 기존 상품은 null',
  })
  approvedListingDate: string | null;
  @ApiProperty({ description: '한 줄 소개', example: 'SaaS 기업 성장성 기반' })
  summary: string;

  @ApiProperty({
    description: '상품 소개',
    example: 'SaaS 기업 성장성 기반 모의투자 상품',
    nullable: true,
    type: String,
  })
  description: string | null;

  @ApiProperty({ example: '마스외전랩' })
  operatorName: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'https://saas.example.com',
  })
  officialUrl: string | null;

  @ApiProperty({ nullable: true, type: String })
  logoImageUrl: string | null;

  @ApiProperty({ description: '대표 이미지' })
  mainImageUrl: string;

  @ApiProperty({
    description:
      '서버에 저장된 대표 이미지를 관리자 토큰으로 받는 경로. 비공개 상품도 볼 수 있다. 외부 URL 이미지면 null이라 mainImageUrl을 그대로 쓴다.',
    example: '/api/admin/stocks/18/main-image',
    nullable: true,
    type: String,
  })
  mainImageAdminPath: string | null;

  @ApiProperty({ description: '총 발행량 (주)', example: 100_000 })
  listedShares: number;

  @ApiProperty({ description: '미체결 주문 건수', example: 24 })
  openOrderCount: number;

  @ApiProperty({
    description:
      '사용자 안내문. 거래 중지·종료할 때 입력한 값이고, 없으면 null',
    example: '가격 데이터 점검으로 거래를 일시 중지합니다.',
    nullable: true,
    type: String,
  })
  statusNotice: string | null;

  @ApiProperty({ type: AdminStockMetricsResDto, description: '서비스 지표 탭' })
  metrics: AdminStockMetricsResDto;
}
