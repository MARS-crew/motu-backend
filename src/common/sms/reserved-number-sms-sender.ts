import { Logger } from '@nestjs/common';
import { Sms, SmsSender } from './sms-sender.js';
import { SmsOutbox } from './sms-outbox.js';

/** seed 테스트 계정이 쓰는 번호 앞자리. 010-0000-xxxx는 통신사가 배정하지 않는 번호다. */
const RESERVED_TEST_NUMBER_PREFIX = '0100000';

export function isReservedTestNumber(phoneNumber: string): boolean {
  return phoneNumber.startsWith(RESERVED_TEST_NUMBER_PREFIX);
}

/**
 * 테스트 번호(010-0000-xxxx)로 가는 SMS는 보내지 않고 보관함에 넣는다. 그 외 번호는 원래 발송기로 보낸다.
 * 받을 수 없는 번호로 발송 비용을 쓰지 않고, QA는 확인 페이지에서 인증번호를 본다.
 */
export class ReservedNumberSmsSender extends SmsSender {
  private readonly logger = new Logger(ReservedNumberSmsSender.name);

  constructor(
    private readonly delegate: SmsSender,
    private readonly outbox: SmsOutbox,
  ) {
    super();
  }

  async send(sms: Sms): Promise<void> {
    if (!isReservedTestNumber(sms.to)) {
      await this.delegate.send(sms);
      return;
    }
    this.logger.log(
      `[SMS] 테스트 번호라 보내지 않고 보관합니다. to=${sms.to}\n${sms.text}`,
    );
    this.outbox.add(sms);
  }
}
