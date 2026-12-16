import {
  ReservedNumberSmsSender,
  isReservedTestNumber,
} from './reserved-number-sms-sender.js';
import { SmsOutbox } from './sms-outbox.js';
import { SmsSender } from './sms-sender.js';

describe('ReservedNumberSmsSender', () => {
  const delegateSend = vi.fn<SmsSender['send']>();
  let outbox: SmsOutbox;
  let sender: ReservedNumberSmsSender;

  beforeEach(() => {
    delegateSend.mockReset().mockResolvedValue(undefined);
    outbox = new SmsOutbox();
    sender = new ReservedNumberSmsSender({ send: delegateSend }, outbox);
  });

  it('테스트 번호(010-0000-xxxx)는 보내지 않고 보관함에 넣는다', async () => {
    const sms = { to: '01000000001', text: '[MOTU] 인증번호 [123456]' };

    await sender.send(sms);

    expect(delegateSend).not.toHaveBeenCalled();
    expect(outbox.list()).toEqual([expect.objectContaining(sms)]);
  });

  it('테스트 계정 SMS는 실제 번호여도 보내지 않고 보관함에 넣는다', async () => {
    await sender.send({
      to: '01012344821',
      text: '[MOTU] 인증번호 [123456]',
      testAccount: true,
    });

    expect(delegateSend).not.toHaveBeenCalled();
    expect(outbox.list()).toEqual([
      {
        to: '01012344821',
        text: '[MOTU] 인증번호 [123456]',
        sentAt: expect.any(Date),
      },
    ]);
  });

  it('그 외 번호는 원래 발송기로 보내고 보관하지 않는다', async () => {
    const sms = { to: '01012344821', text: '[MOTU] 인증번호 [123456]' };

    await sender.send(sms);

    expect(delegateSend).toHaveBeenCalledWith(sms);
    expect(outbox.list()).toEqual([]);
  });

  it('원래 발송기의 실패는 그대로 전달한다', async () => {
    delegateSend.mockRejectedValue(new Error('send failed'));

    await expect(sender.send({ to: '01012344821', text: 'x' })).rejects.toThrow(
      'send failed',
    );
  });

  it.each([
    ['01000000000', true],
    ['01000009999', true],
    ['01000010000', false],
    ['01012345678', false],
  ])('%s → 테스트 번호 %s', (phone, expected) => {
    expect(isReservedTestNumber(phone)).toBe(expected);
  });
});
