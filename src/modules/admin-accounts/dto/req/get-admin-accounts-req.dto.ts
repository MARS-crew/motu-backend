import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { INVALID_REQUEST_MESSAGE } from '../../../../common/constants/validation.constants.js';
import { UserStatus } from '../../../../generated/prisma/client.js';
import {
  ADMIN_ACCOUNT_MAX_PAGE_SIZE,
  ADMIN_ACCOUNT_PAGE_SIZE,
} from '../../admin-accounts.constants.js';

const trimToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

/** 관리자 계정 목록 (ADM-ACC-01) */
export class GetAdminAccountsReqDto {
  @ApiPropertyOptional({
    description: '아이디·관리자명·이메일 (일부만 입력해도 된다)',
    example: 'admin',
  })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString({ message: INVALID_REQUEST_MESSAGE })
  @MaxLength(255, { message: '검색어는 255자 이내로 입력해 주세요.' })
  keyword?: string;

  @ApiPropertyOptional({
    description:
      '계정 상태 (ACTIVE 정상, BLOCKED 정지, LOCKED 잠금). 비우면 전체',
    enum: UserStatus,
  })
  @IsOptional()
  @IsEnum(UserStatus, { message: INVALID_REQUEST_MESSAGE })
  status?: UserStatus;

  @ApiPropertyOptional({ description: '페이지 (1부터)', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: INVALID_REQUEST_MESSAGE })
  @Min(1, { message: INVALID_REQUEST_MESSAGE })
  page: number = 1;

  @ApiPropertyOptional({
    description: `한 페이지 건수 (최대 ${ADMIN_ACCOUNT_MAX_PAGE_SIZE})`,
    default: ADMIN_ACCOUNT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: INVALID_REQUEST_MESSAGE })
  @Min(1, { message: INVALID_REQUEST_MESSAGE })
  @Max(ADMIN_ACCOUNT_MAX_PAGE_SIZE, { message: INVALID_REQUEST_MESSAGE })
  size: number = ADMIN_ACCOUNT_PAGE_SIZE;
}
