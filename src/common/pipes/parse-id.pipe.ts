import {
  type ArgumentMetadata,
  BadRequestException,
  Injectable,
  ParseIntPipe,
} from '@nestjs/common';
import { INVALID_REQUEST_MESSAGE } from '../constants/validation.constants.js';

const INT4_MAX = 2_147_483_647;

/**
 * 경로 값을 정수 ID로 바꾼다. 숫자가 아니거나 int4 범위를 넘으면 영어 기본 문구 대신 한글 문구로 400을 낸다.
 * 범위를 넘는 값이 Prisma까지 가면 500이 나므로 여기서 막는다.
 */
@Injectable()
export class ParseIdPipe extends ParseIntPipe {
  protected readonly max: number = INT4_MAX;

  constructor() {
    super({
      exceptionFactory: () => new BadRequestException(INVALID_REQUEST_MESSAGE),
    });
  }

  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<number> {
    const id = await super.transform(value, metadata);
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id > this.max ||
      id < -this.max - 1
    ) {
      throw new BadRequestException(INVALID_REQUEST_MESSAGE);
    }
    return id;
  }
}

/** BigInt ID(주문·관리자 활동 이력 등)용. number로 정확히 다룰 수 있는 범위까지만 허용한다. */
@Injectable()
export class ParseBigIdPipe extends ParseIdPipe {
  protected override readonly max: number = Number.MAX_SAFE_INTEGER;
}
