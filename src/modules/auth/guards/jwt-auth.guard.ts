import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { AuthenticatedRequest } from '../../../common/auth/auth-user.type.js';
import { IS_OPTIONAL_AUTH_KEY } from '../../../common/auth/optional-auth.decorator.js';
import { IS_PUBLIC_KEY } from '../../../common/auth/public.decorator.js';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { Role } from '../../../generated/prisma/client.js';
import { AuthErrors } from '../auth.errors.js';
import { AuthService } from '../auth.service.js';

interface AccessTokenPayload {
  sub: number;
  role: Role;
  authVersion?: number;
  sid?: string;
}

/**
 * 전역 Guard. `@Public()`이 없는 API는 `Authorization: Bearer <accessToken>`이 있어야 통과한다.
 * 잠김·정지 계정과 관리자 비밀번호 재설정 전에 발급한 토큰은 막는다.
 * `@OptionalAuth()` API는 토큰이 없을 때만 비회원으로 통과시킨다.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isOptionalAuth = this.reflector.getAllAndOverride<boolean>(
      IS_OPTIONAL_AUTH_KEY,
      targets,
    );
    if (isOptionalAuth && !request.headers.authorization) {
      return true;
    }

    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) {
      throw new BusinessException(AuthErrors.UNAUTHORIZED);
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token);
    } catch (error) {
      throw new BusinessException(
        error instanceof TokenExpiredError
          ? AuthErrors.TOKEN_EXPIRED
          : AuthErrors.UNAUTHORIZED,
      );
    }

    // 인증 버전이 추가되기 전에 발급한 토큰은 최초 버전(0)으로 처리한다.
    await this.authService.assertUserActive(
      payload.sub,
      payload.authVersion ?? 0,
    );
    request.user = {
      userId: payload.sub,
      role: payload.role,
      ...(payload.sid && { sessionId: payload.sid }),
    };
    return true;
  }
}
