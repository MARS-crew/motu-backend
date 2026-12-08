import { Injectable } from '@nestjs/common';
import { Mail } from './mail-sender.js';

export interface OutboxMail extends Mail {
  sentAt: Date;
}

/** 보관할 최근 메일 수. 서버를 다시 시작하면 비워진다. */
export const MAIL_OUTBOX_CAPACITY = 50;

/**
 * 실제로 보내지 않은 메일을 메모리에 최근 순으로 보관한다. QA 확인 페이지가 읽는다.
 * 테스트 계정(@*.test) 메일과 BREVO_API_KEY가 없을 때(로컬)의 메일이 쌓인다.
 */
@Injectable()
export class MailOutbox {
  private readonly items: OutboxMail[] = [];

  add(mail: Mail, sentAt: Date = new Date()): void {
    this.items.unshift({ ...mail, sentAt });
    this.items.length = Math.min(this.items.length, MAIL_OUTBOX_CAPACITY);
  }

  /** 최근 발송 순 */
  list(): readonly OutboxMail[] {
    return [...this.items];
  }
}
