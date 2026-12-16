import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { INVALID_REQUEST_MESSAGE } from '../../../../common/constants/validation.constants.js';
import { CursorPageReqDto } from '../../../../common/dto/cursor-page-req.dto.js';
import { ListingApplicationStatus } from '../../../../generated/prisma/client.js';

export class GetListingApplicationsReqDto extends CursorPageReqDto {
  @ApiPropertyOptional({ enum: ListingApplicationStatus })
  @IsOptional()
  @IsEnum(ListingApplicationStatus, { message: INVALID_REQUEST_MESSAGE })
  status?: ListingApplicationStatus;
}
