import { ApiProperty } from '@nestjs/swagger';
import { AdminAccountItemResDto } from './get-admin-accounts-res.dto.js';

export class GetAdminAccountResDto extends AdminAccountItemResDto {
  @ApiProperty({
    description:
      '임시 비밀번호 상태. true면 최초 로그인 후 비밀번호를 바꿔야 한다',
    example: false,
  })
  passwordChangeRequired: boolean;

  @ApiProperty({
    description: '정지 사유. 정지 계정이고 정지 기록이 있을 때만 값이 있다',
    example: '내부 권한 회수',
    nullable: true,
    type: String,
  })
  blockedReason: string | null;

  @ApiProperty({
    description: '정지 처리일시. 정지 계정이고 정지 기록이 있을 때만 값이 있다',
    nullable: true,
    type: Date,
  })
  blockedDate: Date | null;
}
