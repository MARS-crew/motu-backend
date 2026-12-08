import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../config/env.validation.js';
import { BrevoMailSender } from './brevo-mail-sender.js';
import { ConsoleMailSender } from './console-mail-sender.js';
import { MailOutbox } from './mail-outbox.js';
import { MailSender } from './mail-sender.js';
import { ReservedDomainMailSender } from './reserved-domain-mail-sender.js';

/**
 * BREVO_API_KEY가 있으면 Brevo로 보내고, 없으면 서버 로그에 출력한다.
 * 어느 쪽이든 테스트 계정(@*.test) 메일은 보내지 않고 보관함에 넣는다.
 */
function createMailSender(
  config: ConfigService<EnvironmentVariables, true>,
  outbox: MailOutbox,
): MailSender {
  return new ReservedDomainMailSender(createBaseSender(config, outbox), outbox);
}

function createBaseSender(
  config: ConfigService<EnvironmentVariables, true>,
  outbox: MailOutbox,
): MailSender {
  const apiKey = config.get('BREVO_API_KEY', { infer: true });
  if (!apiKey) {
    new Logger(MailModule.name).warn(
      'BREVO_API_KEY가 없어 메일을 보내지 않고 서버 로그에 출력합니다.',
    );
    return new ConsoleMailSender(outbox);
  }

  return new BrevoMailSender({
    apiKey,
    fromEmail: config.get('MAIL_FROM_EMAIL', { infer: true })!,
    fromName: config.get('MAIL_FROM_NAME', { infer: true }),
  });
}

@Global()
@Module({
  providers: [
    MailOutbox,
    {
      provide: MailSender,
      inject: [ConfigService, MailOutbox],
      useFactory: createMailSender,
    },
  ],
  exports: [MailSender, MailOutbox],
})
export class MailModule {}
