import { Logger } from '@nestjs/common';
import { Mail, MailSender, type TrackedMailResult } from './mail-sender.js';
import { MailOutbox } from './mail-outbox.js';

/**
 * `.test`는 실제로 존재할 수 없는 예약 최상위 도메인(RFC 2606)이다. seed 테스트 계정이 쓴다.
 */
export function isReservedTestAddress(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  return domain === 'test' || domain.endsWith('.test');
}

/**
 * 테스트 계정(@*.test)으로 가는 메일은 보내지 않고 보관함에 넣는다. 그 외 메일은 원래 발송기로 보낸다.
 * 받을 수 없는 주소로 Brevo 발송량을 쓰지 않고, QA는 확인 페이지에서 인증번호를 본다.
 */
export class ReservedDomainMailSender extends MailSender {
  private readonly logger = new Logger(ReservedDomainMailSender.name);

  constructor(
    private readonly delegate: MailSender,
    private readonly outbox: MailOutbox,
  ) {
    super();
  }

  async send(mail: Mail): Promise<void> {
    if (this.keep(mail)) return;
    await this.delegate.send(mail);
  }

  async sendTracked(mail: Mail): Promise<TrackedMailResult> {
    // 실제로 보내지 않았으므로 공급자 접수(BREVO)가 아닌 CONSOLE로 알린다.
    if (this.keep(mail)) return { mode: 'CONSOLE', messageId: null };
    return this.delegate.sendTracked(mail);
  }

  private keep(mail: Mail): boolean {
    if (!isReservedTestAddress(mail.to)) return false;
    this.logger.log(
      `[메일] 테스트 주소라 보내지 않고 보관합니다. to=${mail.to} subject=${mail.subject}`,
    );
    this.outbox.add(mail);
    return true;
  }
}
