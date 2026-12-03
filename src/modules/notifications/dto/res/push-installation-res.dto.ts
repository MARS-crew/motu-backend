import { ApiProperty } from '@nestjs/swagger';

export class PushInstallationResDto {
  @ApiProperty({ format: 'uuid' })
  installationId: string;
  @ApiProperty()
  isActive: boolean;
  @ApiProperty({ type: 'integer' })
  version: number;
}
