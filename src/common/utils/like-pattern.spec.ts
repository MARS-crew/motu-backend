import { escapeLike } from './like-pattern.js';

describe('escapeLike', () => {
  it.each([
    ['motu', 'motu'],
    ['_', '\\_'],
    ['50%', '50\\%'],
    ['a\\b', 'a\\\\b'],
    ['%_\\', '\\%\\_\\\\'],
  ])('%s → %s', (value, expected) => {
    expect(escapeLike(value)).toBe(expected);
  });
});
