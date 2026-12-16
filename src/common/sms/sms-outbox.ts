import { Injectable } from '@nestjs/common';
import { Sms } from './sms-sender.js';

export interface OutboxSms extends Sms {
  sentAt: Date;
}

/** 보관할 최근 SMS 수. 서버를 다시 시작하면 비워진다. */
export const SMS_OUTBOX_CAPACITY = 50;

/**
 * 실제로 보내지 않은 SMS(ConsoleSmsSender, 테스트 번호·테스트 계정)를 메모리에 최근 순으로 보관한다.
 * QA 인증번호 확인 페이지가 읽는다. 실제로 보낸 SMS(BrevoSmsSender)는 쌓이지 않는다.
 */
@Injectable()
export class SmsOutbox {
  private readonly items: OutboxSms[] = [];

  add(sms: Sms, sentAt: Date = new Date()): void {
    this.items.unshift({ ...sms, sentAt });
    this.items.length = Math.min(this.items.length, SMS_OUTBOX_CAPACITY);
  }

  /** 최근 발송 순 */
  list(): readonly OutboxSms[] {
    return [...this.items];
  }
}
