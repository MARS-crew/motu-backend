import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../config/env.validation.js';
import { ConsoleSmsSender } from './console-sms-sender.js';
import { ReservedNumberSmsSender } from './reserved-number-sms-sender.js';
import { SmsOutbox } from './sms-outbox.js';
import { SmsSender } from './sms-sender.js';
import { SolapiSmsSender } from './solapi-sms-sender.js';

/**
 * SMS_SENDER(발신번호)가 있으면 솔라피로 보내고(API 키·시크릿은 환경 변수 검증에서 필수), 없으면 서버 로그에 출력한다.
 * 어느 쪽이든 테스트 번호(010-0000-xxxx)는 보내지 않고 QA 확인 페이지용 보관함에 넣는다.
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
  const apiKey = config.get('SOLAPI_API_KEY', { infer: true });
  const apiSecret = config.get('SOLAPI_API_SECRET', { infer: true });
  const from = config.get('SMS_SENDER', { infer: true });
  if (apiKey && apiSecret && from) {
    return new SolapiSmsSender({ apiKey, apiSecret, from });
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
