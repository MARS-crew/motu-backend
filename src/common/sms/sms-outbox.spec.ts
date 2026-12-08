import { describe, expect, it } from 'vitest';
import { SMS_OUTBOX_CAPACITY, SmsOutbox } from './sms-outbox.js';

describe('SmsOutbox', () => {
  it('최근 보낸 SMS가 앞에 온다', () => {
    const outbox = new SmsOutbox();
    outbox.add({ to: '01011112222', text: 'a' });
    outbox.add({ to: '01033334444', text: 'b' });

    expect(outbox.list().map((sms) => sms.text)).toEqual(['b', 'a']);
  });

  it('보관 수를 넘으면 오래된 것부터 버린다', () => {
    const outbox = new SmsOutbox();
    for (let i = 0; i < SMS_OUTBOX_CAPACITY + 5; i++) {
      outbox.add({ to: '01011112222', text: String(i) });
    }

    const items = outbox.list();
    expect(items).toHaveLength(SMS_OUTBOX_CAPACITY);
    expect(items[0].text).toBe(String(SMS_OUTBOX_CAPACITY + 4));
    expect(items.at(-1)?.text).toBe('5');
  });
});
