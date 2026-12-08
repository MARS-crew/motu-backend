import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailOutbox } from './mail-outbox.js';
import { MailSender } from './mail-sender.js';
import {
  ReservedDomainMailSender,
  isReservedTestAddress,
} from './reserved-domain-mail-sender.js';

describe('isReservedTestAddress', () => {
  it('.test 도메인만 테스트 주소로 본다', () => {
    expect(isReservedTestAddress('locked@motu.test')).toBe(true);
    expect(isReservedTestAddress('A@SUB.MOTU.TEST')).toBe(true);
    expect(isReservedTestAddress('a@test')).toBe(true);
    expect(isReservedTestAddress('a@motu.com')).toBe(false);
    expect(isReservedTestAddress('a@test.com')).toBe(false);
    expect(isReservedTestAddress('a@motutest')).toBe(false);
  });
});

describe('ReservedDomainMailSender', () => {
  const send = vi.fn().mockResolvedValue(undefined);
  const sendTracked = vi
    .fn()
    .mockResolvedValue({ mode: 'BREVO', messageId: 'm-1' });
  const delegate = { send, sendTracked } as unknown as MailSender;
  let outbox: MailOutbox;
  let sender: ReservedDomainMailSender;

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    outbox = new MailOutbox();
    sender = new ReservedDomainMailSender(delegate, outbox);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  const testMail = { to: 'user@motu.test', subject: '인증', text: '[123456]' };
  const realMail = {
    to: 'user@example.com',
    subject: '인증',
    text: '[123456]',
  };

  it('테스트 주소 메일은 보내지 않고 보관한다', async () => {
    await sender.send(testMail);

    expect(send).not.toHaveBeenCalled();
    expect(outbox.list()).toMatchObject([testMail]);
  });

  it('테스트 주소 추적 발송은 실제 발송이 아닌 CONSOLE로 알린다', async () => {
    await expect(sender.sendTracked(testMail)).resolves.toEqual({
      mode: 'CONSOLE',
      messageId: null,
    });
    expect(sendTracked).not.toHaveBeenCalled();
    expect(outbox.list()).toHaveLength(1);
  });

  it('그 외 주소는 원래 발송기로 보내고 보관하지 않는다', async () => {
    await sender.send(realMail);
    await expect(sender.sendTracked(realMail)).resolves.toEqual({
      mode: 'BREVO',
      messageId: 'm-1',
    });

    expect(send).toHaveBeenCalledWith(realMail);
    expect(sendTracked).toHaveBeenCalledWith(realMail);
    expect(outbox.list()).toHaveLength(0);
  });
});
