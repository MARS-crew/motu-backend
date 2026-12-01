import { BadRequestException } from '@nestjs/common';
import { INVALID_REQUEST_MESSAGE } from '../constants/validation.constants.js';
import { ParseBigIdPipe, ParseIdPipe } from './parse-id.pipe.js';

const metadata = { type: 'param' as const, data: 'id' };

async function expectBadRequest(pipe: ParseIdPipe, value: string) {
  const error = await pipe
    .transform(value, metadata)
    .catch((err: unknown) => err);
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toMatchObject({
    message: INVALID_REQUEST_MESSAGE,
  });
}

describe('ParseIdPipe', () => {
  const pipe = new ParseIdPipe();

  it.each([
    ['1', 1],
    ['2147483647', 2147483647],
  ])('%s를 숫자 ID로 바꾼다', async (value, expected) => {
    await expect(pipe.transform(value, metadata)).resolves.toBe(expected);
  });

  it.each([
    'abc',
    '1.5',
    '',
    '2147483648',
    '-2147483649',
    '99999999999999999999',
  ])('%s는 400을 낸다', async (value) => {
    await expectBadRequest(pipe, value);
  });
});

describe('ParseBigIdPipe', () => {
  const pipe = new ParseBigIdPipe();

  it('int4를 넘는 ID도 받는다', async () => {
    await expect(pipe.transform('2147483648', metadata)).resolves.toBe(
      2147483648,
    );
    await expect(
      pipe.transform(String(Number.MAX_SAFE_INTEGER), metadata),
    ).resolves.toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each(['abc', '9007199254740992', '99999999999999999999'])(
    '%s는 400을 낸다',
    async (value) => {
      await expectBadRequest(pipe, value);
    },
  );
});
