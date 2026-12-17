import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ListingTwoFactorScopeDto {
  @ApiPropertyOptional({
    description:
      '이 로그인에서 최초 최종 제출을 인증할 본인의 임시저장 신청서 ID',
    example: 42,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  listingApplicationId?: number;
}
