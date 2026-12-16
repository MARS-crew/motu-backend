import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MinLength,
  Max,
  Min,
  ValidateIf,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

/** 인증번호 발송 응답에 인증번호를 함께 내려줄 범위. 테스트 배포에서만 켠다. */
export enum VerificationCodeExposure {
  /** 내려주지 않는다 (기본) */
  Off = 'off',
  /** SMS 인증번호만 내려준다 */
  Sms = 'sms',
  /** SMS·이메일 인증번호를 모두 내려준다 */
  All = 'all',
}

export enum LogLevel {
  Fatal = 'fatal',
  Error = 'error',
  Warn = 'warn',
  Info = 'info',
  Debug = 'debug',
  Trace = 'trace',
}

export class EnvironmentVariables {
  /** 실제 외부 발송은 명시적으로 expo일 때만 활성화한다. */
  @IsEnum({ off: 'off', expo: 'expo' })
  PUSH_DELIVERY_MODE: string = 'off';

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.PUSH_DELIVERY_MODE === 'expo' || !!env.EXPO_PROJECT_ID,
  )
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  EXPO_PROJECT_ID?: string;

  /** Expo enhanced push security용. 앱에 노출하지 않는다. */
  @ValidateIf((env: EnvironmentVariables) => env.PUSH_DELIVERY_MODE === 'expo')
  @IsString()
  @MinLength(1)
  EXPO_ACCESS_TOKEN?: string;

  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @IsInt()
  @Min(0)
  @Max(65535)
  PORT: number = 3000;

  /** 허용할 CORS origin 목록 (쉼표로 구분). 비우면 모든 origin을 허용한다. */
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  /** 공용 로그인 경로에서 관리자 웹 요청으로 처리할 origin 목록 (쉼표로 구분). */
  @IsString()
  ADMIN_WEB_ORIGINS: string = 'https://motu-frontend-admin.vercel.app';

  /** PostgreSQL 접속 URL */
  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @IsEnum(LogLevel)
  LOG_LEVEL: LogLevel = LogLevel.Info;

  /** Access 토큰 서명 키. `openssl rand -base64 32`로 생성한다. */
  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

  /** Access 토큰 유효시간 (초) */
  @IsInt()
  @Min(60)
  JWT_ACCESS_EXPIRES_IN: number = 900;

  /** Refresh 토큰 유효기간 (일) */
  @IsInt()
  @Min(1)
  JWT_REFRESH_EXPIRES_IN_DAYS: number = 14;

  /**
   * 비밀번호 재설정 메일에 넣을 링크. 뒤에 `?token=...`이 붙는다.
   * 메일 앱이 링크로 인식하도록 http(s) 주소를 쓴다. 이 서버의 `/api/auth/password-reset/open`이 앱 딥링크로 넘겨준다.
   */
  @IsUrl({ require_tld: false })
  PASSWORD_RESET_URL: string =
    'http://localhost:3000/api/auth/password-reset/open';

  /** 재설정 링크를 열었을 때 이동할 앱 딥링크. 뒤에 `?token=...`이 붙는다. */
  @Matches(/^[a-z][a-z0-9+.-]*:\/\/\S+$/i)
  PASSWORD_RESET_APP_URL: string = 'motu://new-password';

  /** 관리자 비밀번호 재설정 메일에 넣을 관리자 웹 재설정 화면 주소. 뒤에 `?token=...`이 붙는다. */
  @IsUrl({ require_tld: false })
  ADMIN_PASSWORD_RESET_URL: string =
    'http://localhost:5173/admin/password-reset';

  /** Brevo API 키. 비우면 메일을 보내지 않고 서버 로그에 출력한다. 운영 환경에서는 필수. */
  @ValidateIf(usesBrevo)
  @IsString()
  @IsNotEmpty()
  BREVO_API_KEY?: string;

  /** 발신자 이메일. Brevo에서 발신자 인증을 마친 주소여야 한다. Brevo로 보낼 때 필수. */
  @ValidateIf(usesBrevo)
  @IsEmail()
  MAIL_FROM_EMAIL?: string;

  @IsEnum({ local: 'local', s3: 's3' })
  FILE_STORAGE_DRIVER: string = 'local';

  /** 운영에서 local을 사용하지 못하도록 검증한다. */
  @ValidateIf((env) => env.FILE_STORAGE_DRIVER === 's3')
  @IsUrl({ require_tld: false })
  S3_ENDPOINT?: string;

  @ValidateIf((env) => env.FILE_STORAGE_DRIVER === 's3')
  @IsString()
  @IsNotEmpty()
  S3_BUCKET?: string;

  @ValidateIf((env) => env.FILE_STORAGE_DRIVER === 's3')
  @IsString()
  @IsNotEmpty()
  S3_ACCESS_KEY_ID?: string;

  @ValidateIf((env) => env.FILE_STORAGE_DRIVER === 's3')
  @IsString()
  @IsNotEmpty()
  S3_SECRET_ACCESS_KEY?: string;

  /** 받는 사람에게 보이는 발신자 이름 */
  @IsString()
  @IsNotEmpty()
  MAIL_FROM_NAME: string = 'MOTU';

  /** 솔라피 API 키. SMS_SENDER(발신번호)가 있으면 필수. */
  // .env.example을 그대로 복사하면 빈 값이 들어오므로 발신번호가 있을 때만 검증한다.
  @ValidateIf(usesSolapi)
  @IsString()
  @IsNotEmpty()
  SOLAPI_API_KEY?: string;

  /** 솔라피 API 시크릿. SMS_SENDER(발신번호)가 있으면 필수. */
  @ValidateIf(usesSolapi)
  @IsString()
  @IsNotEmpty()
  SOLAPI_API_SECRET?: string;

  /**
   * SMS 발신번호 (숫자만, 솔라피에 사전 등록한 번호). 있으면 솔라피로 SMS를 실제로 보낸다.
   * 비우면 보내지 않고 서버 로그에 인증번호를 출력한다.
   */
  @ValidateIf(usesSolapi)
  @Matches(/^0\d{8,10}$/)
  SMS_SENDER?: string;

  /**
   * 프론트 연동 테스트용. 켜면 인증번호 발송 응답의 `devCode`에 인증번호를 내려준다.
   * 2차 보안·이메일 인증이 의미가 없어지므로 실제 사용자가 있는 환경에서는 반드시 off로 둔다.
   */
  @IsEnum(VerificationCodeExposure)
  VERIFICATION_CODE_EXPOSURE: VerificationCodeExposure =
    VerificationCodeExposure.Off;

  /**
   * QA용 인증번호 확인 페이지(`/api/qa/sms?key=...`)의 키. 비우면 페이지가 꺼진다(404).
   * 실제로 보내지 않은 SMS와 테스트 계정(@*.test) 메일을 보여준다. 실제 사용자가 있는 환경에서는 비운다.
   */
  @ValidateIf((env: EnvironmentVariables) => !!env.QA_SMS_VIEWER_KEY)
  @MinLength(16)
  QA_SMS_VIEWER_KEY?: string;
}

/** 운영 환경이거나 BREVO_API_KEY가 있으면 Brevo로 메일을 보낸다. */
function usesBrevo(env: EnvironmentVariables): boolean {
  return env.NODE_ENV === NodeEnv.Production || !!env.BREVO_API_KEY;
}

/** 발신번호가 있으면 솔라피로 SMS를 보낸다. */
function usesSolapi(env: EnvironmentVariables): boolean {
  return !!env.SMS_SENDER;
}

/**
 * 앱 시작 시 환경 변수를 검증한다. 값이 잘못되면 서버가 뜨지 않는다.
 */
export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  if (
    validated.NODE_ENV === NodeEnv.Production &&
    validated.FILE_STORAGE_DRIVER !== 's3'
  )
    throw new Error(
      '운영 환경에서는 FILE_STORAGE_DRIVER=s3 설정이 필요합니다.',
    );
  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    const messages = errors
      .flatMap((error) => Object.values(error.constraints ?? {}))
      .join('\n');
    throw new Error(`환경 변수 검증 실패:\n${messages}`);
  }

  return validated;
}
