import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailOutbox, OutboxMail } from '../../common/mail/mail-outbox.js';
import { isReservedTestAddress } from '../../common/mail/reserved-domain-mail-sender.js';
import { OutboxSms, SmsOutbox } from '../../common/sms/sms-outbox.js';
import { EnvironmentVariables } from '../../config/env.validation.js';

/** 인증번호 유효 시간과 같다. 지난 SMS·메일은 흐리게 표시한다. */
const CODE_TTL_MS = 5 * 60 * 1000;

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * QA용 인증번호 확인 페이지. QA_SMS_VIEWER_KEY가 있고 키가 맞을 때만 연다.
 * 실제로 보내지 않은 SMS와 테스트 계정(@*.test) 메일을 보여준다.
 */
@Injectable()
export class QaService {
  private readonly keyHash: Buffer | null;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly smsOutbox: SmsOutbox,
    private readonly mailOutbox: MailOutbox,
  ) {
    const key = config.get('QA_SMS_VIEWER_KEY', { infer: true });
    this.keyHash = key ? hash(key) : null;
  }

  /** 페이지가 켜져 있고 키가 맞는지 확인한다. */
  canView(key: unknown): boolean {
    if (!this.keyHash || typeof key !== 'string' || !key) return false;
    return timingSafeEqual(this.keyHash, hash(key));
  }

  renderPage(now: Date = new Date()): string {
    const smsItems = this.smsOutbox.list();
    const mailItems = this.mailOutbox.list();
    const smsRows = smsItems.length
      ? smsItems.map((sms) => renderSms(sms, now)).join('')
      : '<p class="empty">아직 보낸 SMS가 없습니다.</p>';
    const mailRows = mailItems.length
      ? mailItems.map((mail) => renderMail(mail, now)).join('')
      : '<p class="empty">아직 보낸 메일이 없습니다.</p>';

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<meta name="robots" content="noindex">
<title>MOTU QA 인증번호</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;margin:0 auto;max-width:640px;padding:16px;color:#111}
h1{font-size:18px;margin:0 0 4px}
h2{font-size:16px;margin:20px 0 8px}
.desc{color:#666;font-size:13px;margin:0 0 8px}
.item{border:1px solid #ddd;border-radius:8px;padding:12px;margin-bottom:8px}
.item.expired{opacity:.45}
.meta{display:flex;justify-content:space-between;gap:8px;font-size:13px;color:#666;word-break:break-all}
.subject{font-size:13px;font-weight:600;margin:4px 0 0}
.code{font-size:28px;font-weight:700;letter-spacing:4px;margin:6px 0}
.text{font-size:13px;white-space:pre-wrap;word-break:break-all;margin:0}
.empty{color:#666}
</style>
</head>
<body>
<h1>인증번호 (QA)</h1>
<p class="desc">실제 문자·메일 대신 여기에 표시합니다. 5초마다 새로고침, 5분 지난 항목은 흐리게 보입니다. 서버를 다시 시작하면 비워집니다.</p>
<h2>SMS (최근 ${smsItems.length}건)</h2>
${smsRows}
<h2>메일 · 테스트 계정 @*.test (최근 ${mailItems.length}건)</h2>
${mailRows}
</body>
</html>`;
  }
}

function hash(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function renderSms(sms: OutboxSms, now: Date): string {
  return renderItem(maskPhone(sms.to), sms.sentAt, now, sms.text);
}

function renderMail(mail: OutboxMail, now: Date): string {
  return renderItem(
    isReservedTestAddress(mail.to) ? mail.to : maskEmail(mail.to),
    mail.sentAt,
    now,
    mail.text,
    mail.subject,
  );
}

function renderItem(
  to: string,
  sentAt: Date,
  now: Date,
  text: string,
  subject?: string,
): string {
  const expired = now.getTime() - sentAt.getTime() > CODE_TTL_MS;
  const code = /\[(\d{4,8})\]/.exec(text)?.[1];
  return `<div class="item${expired ? ' expired' : ''}">
<div class="meta"><span>${escapeHtml(to)}</span><span>${timeFormat.format(sentAt)}${expired ? ' · 만료' : ''}</span></div>
${subject ? `<p class="subject">${escapeHtml(subject)}</p>` : ''}
${code ? `<div class="code">${code}</div>` : ''}
<p class="text">${escapeHtml(text)}</p>
</div>`;
}

/** 01012345678 → 010-****-5678. 테스터가 끝 4자리로 자기 번호를 찾는다. */
export function maskPhone(phone: string): string {
  if (phone.length < 8) return '****';
  return `${phone.slice(0, 3)}-****-${phone.slice(-4)}`;
}

/** 테스트 주소가 아닌 메일(로컬 실행)은 앞 2글자만 남긴다. user@example.com → us***@example.com */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
