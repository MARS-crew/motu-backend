import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '../../../common/auth/auth-user.type.js';
import { CurrentUser } from '../../../common/auth/current-user.decorator.js';
import { Roles } from '../../../common/auth/roles.decorator.js';
import { Role } from '../../../generated/prisma/client.js';
import { RegisterPushInstallationReqDto } from '../dto/req/register-push-installation-req.dto.js';
import { PushInstallationResDto } from '../dto/res/push-installation-res.dto.js';
import { PushInstallationsService } from './push-installations.service.js';

@ApiTags('Push Installations')
@ApiBearerAuth()
@Roles(Role.USER)
@Controller('users/me/push-installations')
export class PushInstallationsController {
  constructor(private readonly devices: PushInstallationsService) {}
  @Put(':installationId')
  @ApiOperation({
    summary: '현재 앱 설치의 Expo 푸시 등록·갱신',
    description:
      '본인 세션과 연결한다. 같은 설치의 계정·토큰 변경 시 이전 발송 대기는 무효화한다.',
  })
  @ApiOkResponse({ type: PushInstallationResDto })
  register(
    @CurrentUser() user: AuthUser,
    @Param('installationId', new ParseUUIDPipe()) id: string,
    @Body() dto: RegisterPushInstallationReqDto,
  ) {
    return this.devices.register(user.userId, id, dto);
  }

  @Delete(':installationId')
  @HttpCode(204)
  @ApiOperation({
    summary: '본인 앱 설치의 푸시 연결 해제',
    description: '다른 기기 등록에는 영향을 주지 않는다.',
  })
  @ApiNoContentResponse()
  remove(
    @CurrentUser() user: AuthUser,
    @Param('installationId', new ParseUUIDPipe()) id: string,
  ) {
    return this.devices.remove(user.userId, id);
  }
}
