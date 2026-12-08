import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { MailOutbox } from '../../common/mail/mail-outbox.js';
import { SmsOutbox } from '../../common/sms/sms-outbox.js';
import { EnvironmentVariables } from '../../config/env.validation.js';
import { QaService, escapeHtml, maskEmail, maskPhone } from './qa.service.js';

const KEY = 'qa-key-1234567890';

function createService(
  key: string | undefined,
  outbox = new SmsOutbox(),
  mailOutbox = new MailOutbox(),
) {
  const config = {
    get: () => key,
  } as unknown as ConfigService<EnvironmentVariables, true>;
  return new QaService(config, outbox, mailOutbox);
}

describe('QaService', () => {
  describe('canView', () => {
    it('키가 맞으면 연다', () => {
      expect(createService(KEY).canView(KEY)).toBe(true);
    });

    it('키가 다르거나 없으면 열지 않는다', () => {
      const service = createService(KEY);
      expect(service.canView('wrong')).toBe(false);
      expect(service.canView(undefined)).toBe(false);
      expect(service.canView('')).toBe(false);
      expect(service.canView([KEY])).toBe(false);
    });

    it('QA_SMS_VIEWER_KEY가 없으면 어떤 키로도 열지 않는다', () => {
      const service = createService(undefined);
      expect(service.canView('')).toBe(false);
      expect(service.canView('anything')).toBe(false);
    });
  });

  describe('renderPage', () => {
    it('인증번호와 가린 번호를 보여주고 5분 지난 SMS는 만료로 표시한다', () => {
      const outbox = new SmsOutbox();
      const now = new Date('2026-12-08T03:00:00Z');
      outbox.add(
        { to: '01012342155', text: '[MOTU] 인증번호 [111111] 5분' },
        new Date(now.getTime() - 6 * 60 * 1000),
      );
      outbox.add(
        { to: '01012342155', text: '[MOTU] 인증번호 [629490] 5분' },
        new Date(now.getTime() - 60 * 1000),
      );

      const html = createService(KEY, outbox).renderPage(now);

      expect(html).toContain('<div class="code">629490</div>');
      expect(html).toContain('010-****-2155');
      expect(html).not.toContain('01012342155');
      expect(html.match(/class="item expired"/g)).toHaveLength(1);
      expect(html.indexOf('629490')).toBeLessThan(html.indexOf('111111'));
    });

    it('SMS 본문은 HTML로 해석되지 않게 이스케이프한다', () => {
      const outbox = new SmsOutbox();
      outbox.add({ to: '01012345678', text: '<script>x</script>' });

      const html = createService(KEY, outbox).renderPage();

      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });

    it('보낸 SMS가 없으면 안내 문구를 보여준다', () => {
      expect(createService(KEY).renderPage()).toContain(
        '아직 보낸 SMS가 없습니다',
      );
      expect(createService(KEY).renderPage()).toContain(
        '아직 보낸 메일이 없습니다',
      );
    });

    it('테스트 계정 메일은 주소·제목·인증번호를 보여주고 그 외 주소는 가린다', () => {
      const mailOutbox = new MailOutbox();
      mailOutbox.add({
        to: 'locked@motu.test',
        subject: '[MOTU] 새 기기 확인',
        text: '인증번호는 [482913]입니다. 5분 안에 입력해 주세요.',
      });
      mailOutbox.add({
        to: 'someone@example.com',
        subject: '로컬 메일',
        text: '본문',
      });

      const html = createService(KEY, new SmsOutbox(), mailOutbox).renderPage();

      expect(html).toContain('locked@motu.test');
      expect(html).toContain('[MOTU] 새 기기 확인');
      expect(html).toContain('<div class="code">482913</div>');
      expect(html).toContain('so***@example.com');
      expect(html).not.toContain('someone@example.com');
    });
  });
});

describe('maskPhone', () => {
  it('가운데를 가린다', () => {
    expect(maskPhone('01012345678')).toBe('010-****-5678');
  });

  it('너무 짧으면 전부 가린다', () => {
    expect(maskPhone('1234')).toBe('****');
  });
});

describe('maskEmail', () => {
  it('아이디 앞 2글자만 남긴다', () => {
    expect(maskEmail('user@example.com')).toBe('us***@example.com');
    expect(maskEmail('a@example.com')).toBe('a***@example.com');
  });

  it('형식이 아니면 전부 가린다', () => {
    expect(maskEmail('invalid')).toBe('***');
  });
});

describe('escapeHtml', () => {
  it('특수 문자를 바꾼다', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
