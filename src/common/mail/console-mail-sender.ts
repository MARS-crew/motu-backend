import { Injectable, Logger } from '@nestjs/common';
import { Mail, MailSender, type TrackedMailResult } from './mail-sender.js';
import { MailOutbox } from './mail-outbox.js';

/**
 * 메일을 실제로 보내지 않고 서버 로그에 출력한다. BREVO_API_KEY가 없는 로컬·테스트 환경에서 쓴다.
 * 보관함을 받으면 QA 확인 페이지에서 볼 수 있도록 함께 넣는다.
 */
@Injectable()
export class ConsoleMailSender extends MailSender {
  private readonly logger = new Logger(ConsoleMailSender.name);

  constructor(private readonly outbox?: MailOutbox) {
    super();
  }

  async sendTracked(mail: Mail): Promise<TrackedMailResult> {
    await this.send(mail);
    return { mode: 'CONSOLE', messageId: null };
  }

  send(mail: Mail): Promise<void> {
    this.logger.log(
      `[메일] to=${mail.to} subject=${mail.subject}\n${mail.text}`,
    );
    this.outbox?.add(mail);
    return Promise.resolve();
  }
}
