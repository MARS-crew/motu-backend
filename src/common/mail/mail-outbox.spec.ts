import { describe, expect, it } from 'vitest';
import { MAIL_OUTBOX_CAPACITY, MailOutbox } from './mail-outbox.js';

describe('MailOutbox', () => {
  const mail = (text: string) => ({ to: 'a@motu.test', subject: 's', text });

  it('최근 보낸 메일이 앞에 온다', () => {
    const outbox = new MailOutbox();
    outbox.add(mail('a'));
    outbox.add(mail('b'));

    expect(outbox.list().map((item) => item.text)).toEqual(['b', 'a']);
  });

  it('보관 수를 넘으면 오래된 것부터 버린다', () => {
    const outbox = new MailOutbox();
    for (let i = 0; i < MAIL_OUTBOX_CAPACITY + 3; i++)
      outbox.add(mail(String(i)));

    const items = outbox.list();
    expect(items).toHaveLength(MAIL_OUTBOX_CAPACITY);
    expect(items[0].text).toBe(String(MAIL_OUTBOX_CAPACITY + 2));
    expect(items.at(-1)?.text).toBe('3');
  });
});
