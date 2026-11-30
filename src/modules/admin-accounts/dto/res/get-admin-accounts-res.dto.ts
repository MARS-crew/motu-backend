import { ApiProperty } from '@nestjs/swagger';
import { UserStatus } from '../../../../generated/prisma/client.js';

export class AdminAccountItemResDto {
  @ApiProperty({ description: '관리자 user_id', example: 4 })
  userId: number;

  @ApiProperty({ description: '관리자 아이디', example: 'admin01' })
  loginId: string;

  @ApiProperty({
    description:
      '관리자명. 관리자명이 없는 seed 관리자는 닉네임, 그것도 없으면 아이디',
    example: '김관리',
  })
  name: string;

  @ApiProperty({
    description: '이메일',
    example: 'kim@motu.app',
    nullable: true,
    type: String,
  })
  email: string | null;

  @ApiProperty({
    description: '계정 상태 (ACTIVE 정상, BLOCKED 정지, LOCKED 잠금)',
    enum: UserStatus,
  })
  userStatus: UserStatus;

  @ApiProperty({
    description: '담당 업무 (참고값). 없으면 null',
    example: '상장 심사',
    nullable: true,
    type: String,
  })
  duty: string | null;

  @ApiProperty({ description: '생성일시' })
  createDate: Date;

  @ApiProperty({
    description: '최근 로그인 일시. 로그인한 적이 없으면 null',
    nullable: true,
    type: Date,
  })
  lastLoginDate: Date | null;
}

export class GetAdminAccountsResDto {
  @ApiProperty({ type: [AdminAccountItemResDto], description: '최근 생성순' })
  items: AdminAccountItemResDto[];

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  size: number;

  @ApiProperty({ description: '전체 건수', example: 4 })
  totalCount: number;
}
