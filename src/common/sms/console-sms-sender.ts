import { Injectable, Logger } from '@nestjs/common';
import { Sms, SmsSender } from './sms-sender.js';
import { SmsOutbox } from './sms-outbox.js';

/**
 * SMS를 실제로 보내지 않고 서버 로그에 출력한다. SMS_SENDER가 없을 때 쓴다 (로컬, 발송 전 운영).
 * QA 확인 페이지에서 볼 수 있도록 보관함에도 넣는다.
 */
@Injectable()
export class ConsoleSmsSender extends SmsSender {
  private readonly logger = new Logger(ConsoleSmsSender.name);

  constructor(private readonly outbox: SmsOutbox) {
    super();
  }

  send(sms: Sms): Promise<void> {
    this.logger.log(`[SMS] to=${sms.to}\n${sms.text}`);
    this.outbox.add(sms);
    return Promise.resolve();
  }
}
