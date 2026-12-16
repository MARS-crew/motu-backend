import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../config/env.validation.js';
import { BrevoSmsSender } from './brevo-sms-sender.js';
import { ConsoleSmsSender } from './console-sms-sender.js';
import { ReservedNumberSmsSender } from './reserved-number-sms-sender.js';
import { SmsOutbox } from './sms-outbox.js';
import { SmsSender } from './sms-sender.js';

/**
 * BREVO_API_KEY와 SMS_SENDER가 모두 있으면 Brevo로 보내고, 없으면 서버 로그에 출력한다.
 * 어느 쪽이든 테스트 번호(010-0000-xxxx)와 테스트 계정(@*.test)의 SMS는 보내지 않고 QA 확인 페이지용 보관함에 넣는다.
 */
function createSmsSender(
  config: ConfigService<EnvironmentVariables, true>,
  outbox: SmsOutbox,
): SmsSender {
  return new ReservedNumberSmsSender(createBaseSender(config, outbox), outbox);
}

function createBaseSender(
  config: ConfigService<EnvironmentVariables, true>,
  outbox: SmsOutbox,
): SmsSender {
  const apiKey = config.get('BREVO_API_KEY', { infer: true });
  const sender = config.get('SMS_SENDER', { infer: true });
  if (apiKey && sender) {
    return new BrevoSmsSender({ apiKey, sender });
  }

  new Logger(SmsModule.name).warn(
    'SMS_SENDER가 없어 SMS를 보내지 않고 서버 로그에 출력합니다.',
  );
  return new ConsoleSmsSender(outbox);
}

@Global()
@Module({
  providers: [
    SmsOutbox,
    {
      provide: SmsSender,
      inject: [ConfigService, SmsOutbox],
      useFactory: createSmsSender,
    },
  ],
  exports: [SmsSender, SmsOutbox],
})
export class SmsModule {}
