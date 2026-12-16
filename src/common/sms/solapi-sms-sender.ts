import { Logger } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { BusinessException } from '../exceptions/business.exception.js';
import { SmsErrors } from './sms.errors.js';
import { Sms, SmsSender } from './sms-sender.js';

const SOLAPI_SEND_URL = 'https://api.solapi.com/messages/v4/send-many/fast';
const REQUEST_TIMEOUT_MS = 10_000;

export interface SolapiSmsSenderOptions {
  apiKey: string;
  apiSecret: string;
  /** 솔라피에 사전 등록한 발신번호 (숫자만) */
  from: string;
}

/** 솔라피 발송 응답 중 실패 확인에 쓰는 부분 */
interface SolapiSendResponse {
  failedMessageList?: { statusCode?: string; statusMessage?: string }[];
}

/**
 * 국내 SMS 업체 솔라피 HTTPS API로 SMS를 보낸다. 본문 길이에 따라 SMS·LMS는 솔라피가 정한다.
 * https://solapi.com/developers
 */
export class SolapiSmsSender extends SmsSender {
  private readonly logger = new Logger(SolapiSmsSender.name);

  constructor(private readonly options: SolapiSmsSenderOptions) {
    super();
  }

  /** 발송하지 못하면 원인은 로그에 남기고 503 SMS_SEND_FAILED로 알린다. */
  async send(sms: Sms): Promise<void> {
    let response: Response;
    try {
      response = await this.request(sms);
    } catch (error) {
      this.logger.error(
        '솔라피 SMS 발송 요청 실패',
        error instanceof Error ? error.stack : String(error),
      );
      throw new BusinessException(SmsErrors.SEND_FAILED);
    }

    const body = await response.text().catch(() => '');
    if (!response.ok) {
      this.logger.error(`솔라피 SMS 발송 실패: ${response.status} ${body}`);
      throw new BusinessException(SmsErrors.SEND_FAILED);
    }

    // 200이어도 메시지별 접수 실패(발신번호 미등록, 잔액 부족 등)는 failedMessageList로 온다.
    const failed = parseFailedMessages(body);
    if (failed.length > 0) {
      this.logger.error(`솔라피 SMS 접수 실패: ${JSON.stringify(failed)}`);
      throw new BusinessException(SmsErrors.SEND_FAILED);
    }
  }

  private request(sms: Sms): Promise<Response> {
    return fetch(SOLAPI_SEND_URL, {
      method: 'POST',
      headers: {
        authorization: createAuthorization(
          this.options.apiKey,
          this.options.apiSecret,
        ),
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        messages: [{ to: sms.to, from: this.options.from, text: sms.text }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }
}

/**
 * 솔라피 API 키 인증 헤더. 요청마다 date + salt를 API 시크릿으로 HMAC-SHA256 서명한다.
 * date는 ISO 8601(공식 SDK처럼 밀리초 없이), salt는 영문·숫자 32자.
 */
export function createAuthorization(
  apiKey: string,
  apiSecret: string,
  date: string = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  salt: string = randomBytes(16).toString('hex'),
): string {
  const signature = createHmac('sha256', apiSecret)
    .update(date + salt)
    .digest('hex');
  return `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
}

function parseFailedMessages(
  body: string,
): NonNullable<SolapiSendResponse['failedMessageList']> {
  try {
    const parsed = JSON.parse(body) as SolapiSendResponse;
    return parsed.failedMessageList ?? [];
  } catch {
    return [];
  }
}
