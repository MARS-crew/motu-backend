import { createHmac } from 'node:crypto';
import { SolapiSmsSender, createAuthorization } from './solapi-sms-sender.js';

describe('SolapiSmsSender', () => {
  const fetchMock = vi.fn();
  const sender = new SolapiSmsSender({
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
    from: '0212345678',
  });
  const sms = { to: '01012344821', text: '[MOTU] 인증번호 [123456]' };

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('솔라피 API로 발신번호·수신번호·본문을 서명 헤더와 함께 보낸다', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"groupInfo":{},"failedMessageList":[]}', { status: 200 }),
    );

    await sender.send(sms);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.solapi.com/messages/v4/send-many/fast');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^HMAC-SHA256 apiKey=test-api-key, date=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z, salt=[0-9a-f]{32}, signature=[0-9a-f]{64}$/,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [
        {
          to: '01012344821',
          from: '0212345678',
          text: '[MOTU] 인증번호 [123456]',
        },
      ],
    });
  });

  it('실패 응답을 주면(인증 오류 등) 503 SMS_SEND_FAILED로 알린다', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"errorCode":"InvalidAPIKey"}', { status: 403 }),
    );

    await expect(sender.send(sms)).rejects.toMatchObject({
      response: { code: 'SMS_SEND_FAILED' },
      status: 503,
    });
  });

  it('200이어도 메시지 접수에 실패하면(발신번호 미등록, 잔액 부족 등) 503으로 알린다', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        '{"failedMessageList":[{"statusCode":"1062","statusMessage":"발신번호 미등록"}]}',
        { status: 200 },
      ),
    );

    await expect(sender.send(sms)).rejects.toMatchObject({
      response: { code: 'SMS_SEND_FAILED' },
    });
  });

  it('요청 자체가 실패해도 503 SMS_SEND_FAILED로 알린다', async () => {
    fetchMock.mockRejectedValue(new Error('The operation was aborted'));

    await expect(sender.send(sms)).rejects.toMatchObject({
      response: { code: 'SMS_SEND_FAILED' },
    });
  });

  it('date + salt를 API 시크릿으로 HMAC-SHA256 서명한다', () => {
    const date = '2026-12-16T01:00:00Z';
    const salt = 'a'.repeat(32);
    const signature = createHmac('sha256', 'secret')
      .update(date + salt)
      .digest('hex');

    expect(createAuthorization('key', 'secret', date, salt)).toBe(
      `HMAC-SHA256 apiKey=key, date=${date}, salt=${salt}, signature=${signature}`,
    );
  });
});
