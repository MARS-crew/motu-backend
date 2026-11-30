import { HttpStatus } from '@nestjs/common';
import { ErrorDefinition } from '../../common/exceptions/business.exception.js';

export const AuthErrors = {
  INVALID_CREDENTIALS: {
    code: 'AUTH_INVALID_CREDENTIALS',
    message: '아이디 또는 비밀번호를 확인해 주세요.',
    status: HttpStatus.UNAUTHORIZED,
  },
  ACCOUNT_LOCKED: {
    code: 'AUTH_ACCOUNT_LOCKED',
    message:
      '비밀번호 입력 실패가 5회 누적되어 계정이 잠겼습니다. 문의하기를 통해 잠금 해제를 요청해 주세요.',
    status: HttpStatus.FORBIDDEN,
  },
  ACCOUNT_BLOCKED: {
    code: 'AUTH_ACCOUNT_BLOCKED',
    message: '이용이 정지된 계정입니다. 문의하기를 통해 확인해 주세요.',
    status: HttpStatus.FORBIDDEN,
  },
  /** 탈퇴한 관리자 로그인 (ADM-AUTH-01-E01). 회원 탈퇴는 아이디가 바뀌어 일반 로그인 실패로 응답한다. */
  ADMIN_ACCOUNT_WITHDRAWN: {
    code: 'AUTH_ADMIN_ACCOUNT_WITHDRAWN',
    message: '탈퇴한 관리자 계정입니다.',
    status: HttpStatus.FORBIDDEN,
  },
  UNAUTHORIZED: {
    code: 'AUTH_UNAUTHORIZED',
    message: '로그인이 필요합니다.',
    status: HttpStatus.UNAUTHORIZED,
  },
  /** 프론트는 이 코드를 받으면 Refresh 토큰으로 재발급한다. */
  TOKEN_EXPIRED: {
    code: 'AUTH_TOKEN_EXPIRED',
    message: '로그인이 만료되었습니다.',
    status: HttpStatus.UNAUTHORIZED,
  },
  INVALID_REFRESH_TOKEN: {
    code: 'AUTH_INVALID_REFRESH_TOKEN',
    message: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    status: HttpStatus.UNAUTHORIZED,
  },
  EMAIL_NOT_REGISTERED: {
    code: 'AUTH_EMAIL_NOT_REGISTERED',
    message:
      '가입된 계정이 없습니다. 이메일을 확인하거나 회원가입을 진행해 주세요.',
    status: HttpStatus.NOT_FOUND,
  },
  /** 관리자 비밀번호 재설정: 회원 이메일·미등록·탈퇴 관리자 (ADM-AUTH-02) */
  ADMIN_EMAIL_NOT_REGISTERED: {
    code: 'AUTH_ADMIN_EMAIL_NOT_REGISTERED',
    message: '등록된 관리자 이메일이 아닙니다.',
    status: HttpStatus.NOT_FOUND,
  },
  INVALID_PASSWORD_RESET_TOKEN: {
    code: 'AUTH_INVALID_PASSWORD_RESET_TOKEN',
    message:
      '재설정 링크가 만료되었거나 이미 사용되었습니다. 비밀번호 재설정을 다시 요청해 주세요.',
    status: HttpStatus.BAD_REQUEST,
  },
  SAME_AS_CURRENT_PASSWORD: {
    code: 'AUTH_SAME_AS_CURRENT_PASSWORD',
    message: '현재 비밀번호와 다른 비밀번호를 입력해 주세요.',
    status: HttpStatus.BAD_REQUEST,
  },
  /** 새 기기 확인용 로그인 토큰이 없거나 만료됨. 프론트는 로그인 화면으로 돌아간다. */
  INVALID_LOGIN_TOKEN: {
    code: 'AUTH_INVALID_LOGIN_TOKEN',
    message: '로그인 확인 정보가 올바르지 않습니다. 다시 로그인해 주세요.',
    status: HttpStatus.UNAUTHORIZED,
  },
  FORBIDDEN: {
    code: 'AUTH_FORBIDDEN',
    message: '접근 권한이 없습니다.',
    status: HttpStatus.FORBIDDEN,
  },
} as const satisfies Record<string, ErrorDefinition>;
