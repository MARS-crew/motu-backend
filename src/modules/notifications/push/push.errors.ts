import { HttpStatus } from '@nestjs/common';
import type { ErrorDefinition } from '../../../common/exceptions/business.exception.js';

export const PushErrors = {
  NOT_CONFIGURED: {
    code: 'PUSH_NOT_CONFIGURED',
    message: '푸시 프로젝트가 준비되지 않았습니다.',
    status: HttpStatus.SERVICE_UNAVAILABLE,
  },
  INVALID_SESSION: {
    code: 'PUSH_INVALID_SESSION',
    message: '현재 로그인 세션으로 기기를 다시 등록해 주세요.',
    status: HttpStatus.CONFLICT,
  },
  IN_USE: {
    code: 'PUSH_INSTALLATION_IN_USE',
    message:
      '다른 계정에서 사용 중인 기기입니다. 기존 계정에서 해제한 뒤 다시 등록해 주세요.',
    status: HttpStatus.CONFLICT,
  },
  PROJECT_MISMATCH: {
    code: 'PUSH_PROJECT_MISMATCH',
    message: '푸시 프로젝트가 일치하지 않습니다.',
    status: HttpStatus.BAD_REQUEST,
  },
  NOT_FOUND: {
    code: 'PUSH_INSTALLATION_NOT_FOUND',
    message: '등록된 본인 기기를 찾을 수 없습니다.',
    status: HttpStatus.NOT_FOUND,
  },
} as const satisfies Record<string, ErrorDefinition>;
