import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, Length, Matches } from 'class-validator';

export class RegisterPushInstallationReqDto {
  @ApiProperty({ example: 'ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]' })
  @IsString()
  @Length(20, 255)
  @Matches(/^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$/)
  expoPushToken: string;

  @ApiProperty({ enum: ['android', 'ios'] })
  @IsIn(['android', 'ios'])
  platform: string;

  @ApiProperty({ format: 'uuid', description: '앱의 EAS projectId' })
  @IsUUID()
  projectId: string;

  @ApiProperty({
    description:
      '인증된 본인 세션의 최신 Refresh 토큰. 저장·응답·로그에 남기지 않는다.',
    writeOnly: true,
  })
  @IsString()
  @Length(40, 512)
  refreshToken: string;
}
