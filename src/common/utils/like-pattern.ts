/**
 * Prisma의 contains는 LIKE로 바뀌므로 검색어의 패턴 문자(\ % _)를 이스케이프해 글자 그대로 찾게 한다.
 * 이스케이프하지 않으면 `_` 하나로 전체가 검색된다.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
