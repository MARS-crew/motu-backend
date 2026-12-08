import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxSms, SmsOutbox } from '../../common/sms/sms-outbox.js';
import { EnvironmentVariables } from '../../config/env.validation.js';

/** 인증번호 유효 시간과 같다. 지난 SMS는 흐리게 표시한다. */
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
 * QA용 SMS 인증번호 확인 페이지. QA_SMS_VIEWER_KEY가 있고 키가 맞을 때만 연다.
 */
@Injectable()
export class QaService {
  private readonly keyHash: Buffer | null;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly outbox: SmsOutbox,
  ) {
    const key = config.get('QA_SMS_VIEWER_KEY', { infer: true });
    this.keyHash = key ? hash(key) : null;
  }

  /** 페이지가 켜져 있고 키가 맞는지 확인한다. */
  canView(key: unknown): boolean {
    if (!this.keyHash || typeof key !== 'string' || !key) return false;
    return timingSafeEqual(this.keyHash, hash(key));
  }

  renderSmsPage(now: Date = new Date()): string {
    const items = this.outbox.list();
    const rows = items.length
      ? items.map((sms) => renderRow(sms, now)).join('')
      : '<p class="empty">아직 보낸 SMS가 없습니다. 서버를 다시 시작하면 목록이 비워집니다.</p>';

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<meta name="robots" content="noindex">
<title>MOTU QA SMS</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;margin:0 auto;max-width:640px;padding:16px;color:#111}
h1{font-size:18px;margin:0 0 4px}
.desc{color:#666;font-size:13px;margin:0 0 16px}
.sms{border:1px solid #ddd;border-radius:8px;padding:12px;margin-bottom:8px}
.sms.expired{opacity:.45}
.meta{display:flex;justify-content:space-between;font-size:13px;color:#666}
.code{font-size:28px;font-weight:700;letter-spacing:4px;margin:6px 0}
.text{font-size:13px;white-space:pre-wrap;margin:0}
.empty{color:#666}
</style>
</head>
<body>
<h1>SMS 인증번호 (QA)</h1>
<p class="desc">실제 문자 대신 여기에 표시합니다. 최근 ${items.length}건, 5초마다 새로고침. 5분 지난 번호는 흐리게 보입니다.</p>
${rows}
</body>
</html>`;
  }
}

function hash(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function renderRow(sms: OutboxSms, now: Date): string {
  const expired = now.getTime() - sms.sentAt.getTime() > CODE_TTL_MS;
  const code = /\[(\d{4,8})\]/.exec(sms.text)?.[1];
  return `<div class="sms${expired ? ' expired' : ''}">
<div class="meta"><span>${escapeHtml(maskPhone(sms.to))}</span><span>${timeFormat.format(sms.sentAt)}${expired ? ' · 만료' : ''}</span></div>
${code ? `<div class="code">${code}</div>` : ''}
<p class="text">${escapeHtml(sms.text)}</p>
</div>`;
}

/** 01012345678 → 010-****-5678. 테스터가 끝 4자리로 자기 번호를 찾는다. */
export function maskPhone(phone: string): string {
  if (phone.length < 8) return '****';
  return `${phone.slice(0, 3)}-****-${phone.slice(-4)}`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
