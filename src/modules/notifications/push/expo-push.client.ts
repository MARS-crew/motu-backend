import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../../config/env.validation.js';

export type PushProviderResult =
  | { kind: 'ticket'; receiptId: string }
  | { kind: 'accepted' }
  | { kind: 'pending' }
  | { kind: 'error'; code: string; retryable: boolean; deactivate?: boolean }
  | { kind: 'unknown'; code: string };

type ProviderItem = {
  status?: unknown;
  id?: unknown;
  details?: { error?: unknown };
};
const errorResult = (code: unknown): PushProviderResult => ({
  kind: 'error',
  code:
    typeof code === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(code)
      ? code
      : 'PROVIDER_ERROR',
  retryable: code === 'MessageRateExceeded' || code === 'TOO_MANY_REQUESTS',
  deactivate: code === 'DeviceNotRegistered',
});

@Injectable()
export class ExpoPushClient {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async send(message: Record<string, unknown>): Promise<PushProviderResult> {
    return this.request('send', message);
  }

  async receipt(receiptId: string): Promise<PushProviderResult> {
    return this.request('getReceipts', { ids: [receiptId] }, receiptId);
  }

  private async request(
    path: 'send' | 'getReceipts',
    body: unknown,
    receiptId?: string,
  ): Promise<PushProviderResult> {
    if (this.config.get('PUSH_DELIVERY_MODE', { infer: true }) !== 'expo') {
      return { kind: 'error', code: 'DELIVERY_DISABLED', retryable: false };
    }
    try {
      const response = await fetch('https://exp.host/--/api/v2/push/' + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization:
            'Bearer ' + this.config.get('EXPO_ACCESS_TOKEN', { infer: true }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 429 || response.status >= 500) {
        return {
          kind: 'error',
          code: 'HTTP_' + response.status,
          retryable: true,
        };
      }
      if (!response.ok) {
        return {
          kind: 'error',
          code: 'HTTP_' + response.status,
          retryable: false,
        };
      }
      const data = (await response.json()) as {
        data?: ProviderItem | ProviderItem[] | Record<string, ProviderItem>;
        errors?: { code?: unknown }[];
      };
      if (data.errors?.length) {
        return errorResult(data.errors[0].code);
      }
      const item = receiptId
        ? (data.data as Record<string, ProviderItem> | undefined)?.[receiptId]
        : Array.isArray(data.data)
          ? data.data[0]
          : (data.data as ProviderItem | undefined);
      if (!item && receiptId) {
        return { kind: 'pending' };
      }
      if (item?.status === 'error') {
        return errorResult(item.details?.error);
      }
      if (item?.status === 'ok') {
        if (receiptId) {
          return { kind: 'accepted' };
        }
        if (
          typeof item.id === 'string' &&
          item.id.length > 0 &&
          item.id.length <= 255
        ) {
          return { kind: 'ticket', receiptId: item.id };
        }
      }
      return { kind: 'unknown', code: 'INVALID_RESPONSE' };
    } catch {
      // 전송 시 타임아웃은 접수 여부가 불명확하다. 같은 메시지를 자동 재발송하지 않는다.
      return receiptId
        ? { kind: 'error', code: 'RECEIPT_NETWORK_ERROR', retryable: true }
        : { kind: 'unknown', code: 'SEND_NETWORK_UNKNOWN' };
    }
  }
}
