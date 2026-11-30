# 대시보드

[← API 명세서 목차](README.md)

관리자 운영 대시보드의 지표 카드, 거래량·거래대금 추이, 서비스 주요 지표와 그 지표를 위한 일별 통계입니다.

- 화면: `[2차 개발]모투화면설계서.pptx`의 ADM-DB-01 운영 현황, ADM-DB-01-01 거래대금 선택 상태, ADM-MON-03 서비스 주요 지표
- 최근 운영 이력은 [관리자 활동 이력](admin-activity-logs.md)의 `GET /admin/activity-logs`를 쓴다.

모두 **관리자** 토큰이 필요하다. 하루 기준은 한국 시간 00시다.

| 화면 요소 | API |
|---|---|
| 상단 카드 (전체 회원·상장 상품·처리 대기·이상 거래) | `GET /admin/dashboard/kpis` |
| 거래량·거래대금 추이 | `GET /admin/dashboard/trade-trend` |
| 최근 운영 이력 · 7일 | `GET /admin/activity-logs?from=7일 전&size=4` |

## 지표 카드

`GET /admin/dashboard/kpis` — 화면 진입·새로고침 시 호출한다. 지금 값을 세고 어제 마감 값과 비교한다.

| 카드 | 값 | 전일 대비 |
|---|---|---|
| 전체 회원 `userCount` | 일반 회원 수 (잠김·정지 포함, 관리자·탈퇴 회원 제외) | `userChangeRate` 증감률(%, 소수점 둘째 자리). 오늘 00시 전에 가입했고 그때 탈퇴하지 않은 회원 수와 비교한다. 0명이면 `null` |
| 상장 상품 `listedStockCount` | 거래 중·거래 중지 상품 수 | `listedStockChange` 건수 차이 |
| 처리 대기 `pendingCount` | 상장 심사 대기 `pendingListingCount` + 계정 문의 대기 `pendingInquiryCount` | `pendingChange` 건수 차이 |
| 이상 거래 `anomalyCount` | 미처리 건수 (미처리 `PENDING` + 확인중 `REVIEWING`) | `anomalyChange` 건수 차이 |

- 상장 상품·처리 대기·이상 거래는 일별 통계의 어제 행과 비교한다. 어제 행이 없거나 밀린 날이라 값이 없으면 `null`이다. 00시가 지나고 배치가 돌기 전(최대 약 11분)에도 `null`일 수 있다. **전일 대비 값이 `null`이면 화면은 증감 표시를 숨긴다.**
- 상장 심사 대기는 접수(`SUBMITTED`)와 검토 중(`UNDER_REVIEW`)을 센다. 보완 요청(`REVISION_REQUESTED`)은 신청자 대기라 뺀다.
- [계정 문의]는 ADM-INQ-01을 연다.

## 거래량·거래대금 추이

`GET /admin/dashboard/trade-trend?range=` — 전체 상품의 구간별 거래량(주)·거래대금(P)과 선택 구간 합계. 한 응답에 두 값이 모두 있어 [거래량]/[거래대금] 전환은 다시 호출하지 않는다.

| `range` | 조회 범위 | 단위 `unit` | 구간 수 |
|---|---|---|---|
| `HOUR_1` | 지금이 속한 5분 구간까지 최근 1시간 | `MINUTE_5` | 12 |
| `HOUR_6` | 지금이 속한 30분 구간까지 최근 6시간 | `MINUTE_30` | 12 |
| `DAY_1` | 오늘 00:00 ~ 24:00 | `HOUR_3` | 8 |
| `WEEK_1` | 오늘 포함 최근 7일 | `DAY` | 7 |
| `MONTH_1` | 오늘 포함 최근 30일 | `DAY` | 30 |
| `ALL` | 첫 체결일 ~ 오늘. 체결이 없으면 오늘 | `MONTH` | 달 수 |
| `CUSTOM` | `from` 00:00 ~ `to` 24:00 (YYYY-MM-DD, 둘 다 포함). 월별이면 시작일을 첫 체결일로 자른다 | 1일 이내 `HOUR`, 31일 이내 `DAY`, 초과 `MONTH` | 구간 수 |

- 응답: `from`(포함)·`to`(포함하지 않음), 화면 표시용 `periodLabel`(예: `2026.09.11 00:00 ~ 24:00`, `2026.09.05 ~ 2026.09.11`), 합계 `totalVolume`·`totalTradeAmount`, 시간순 `buckets[{ time, volume, tradeAmount }]`. 체결이 없는 구간도 0으로 들어간다.
- 월별 구간의 `time`은 그 달 1일 00시이고, 값은 조회 범위 안의 날만 합한다.
- 1일 이내는 분·시간봉을, 일별·월별은 일별 통계를 읽는다. 일별 통계가 아직 없는 날(오늘, 00시 직후의 어제)은 일봉 합계로 채운다.
- `CUSTOM` 월별에서 `from`이 첫 체결일보다 이르면 응답의 `from`·`periodLabel`은 첫 체결일부터다. 기간 전체가 체결 전이거나 체결이 없으면 `to` 하루만 남긴다(값 0). 단위는 요청한 기간 길이로 정한다.
- `CUSTOM`에서 시작일·종료일이 없거나, 시작일이 종료일보다 늦거나, 종료일이 오늘보다 늦으면 `400 / DASHBOARD_INVALID_PERIOD`. 날짜 형식이 틀리면 `400 / BAD_REQUEST`.

## 서비스 주요 지표 (ADM-MON-03)

`GET /admin/dashboard/service-metrics`

| 쿼리 | 설명 |
|---|---|
| `from`, `to` | 시작일·종료일 (YYYY-MM-DD, 한국 날짜, **둘 다 포함**). 최대 365일, 종료일은 오늘까지 |
| `unit` | 그래프 단위. `DAY` 일별(기본) / `WEEK` 주별(월요일 시작) / `MONTH` 월별 |

**직전 기간**은 시작일 바로 앞의 같은 일수다. 예: 9/1~9/8 → 8/24~8/31

| 응답 | 설명 |
|---|---|
| `period`, `previousPeriod` | `{ from, to }` 현재·직전 기간 (한국 날짜, 포함) |
| `summary.userCount` | 전체 회원: 기간 마지막 날 끝 기준 일반 회원 수 (탈퇴 제외) |
| `summary.activeUserCount` | 활성 회원: 기간 중 로그인하거나 로그인을 갱신한 일반 회원 수 |
| `summary.listedStockCount` | 상장 상품: 기간 마지막 날까지 거래를 시작한 상품 수 (삭제 제외, 이후 종료된 상품도 포함) |
| `summary.listingApplicationCount` | 상장 신청: 기간 중 최종 제출된 신청 수 (보완 재제출은 세지 않음) |
| `buckets[]`, `previousBuckets[]` | 현재·직전 기간 그래프 `{ from, to, volume, tradeAmount }` (오래된 순). 거래량 단위 주, 거래대금 단위 P |

- 회원 카드(`userCount`, `activeUserCount`)는 `{ current, previous, changeRate }`입니다. 증감률은 %이고 소수점 둘째 자리까지이며, 직전 값이 0이면 `null`입니다.
- 상장 카드(`listedStockCount`, `listingApplicationCount`)는 `{ current, previous, change }`입니다. `change`는 증감 건수(현재 − 직전)입니다.
- 그래프 구간의 `from`·`to`가 X축의 실제 날짜 구간입니다. 주별·월별의 첫·마지막 구간은 조회 기간 안쪽으로 잘립니다. 예: 9/1(화)~9/14(월) 주별 → 9/1~9/6, 9/7~9/13, 9/14~9/14
- 현재 구간과 직전 구간은 순서대로 짝을 짓습니다. 주별·월별은 두 기간이 걸치는 주·달 수가 달라 개수가 다를 수 있습니다.
- 거래량/거래대금 전환은 같은 응답의 `volume`·`tradeAmount`를 씁니다. 체결이 없는 구간도 0으로 들어갑니다.
- 상품 종료 시점 이력이 남지 않아, 상장 상품은 "거래 중" 상품 수가 아니라 거래를 시작한 상품 누적입니다. 지금 거래 중인 상품 수는 대시보드 지표 카드의 `listedStockCount`입니다.

| 에러 | 상황 |
|---|---|
| 400 `DASHBOARD_METRICS_INVALID_PERIOD` | 시작일이 종료일보다 늦음, 종료일이 오늘 뒤, 365일 초과 |
| 400 `BAD_REQUEST` | 날짜 누락·형식 오류, 단위 값 오류 |

## 일별 통계 배치

- `DailyStatsBatchService`가 서버 시작 시와 10분마다 실행한다. Railway에 별도의 Cron 서비스나 새 환경 변수는 필요 없다. 서버가 실행 중이어야 동작한다.
- 하루 기준은 한국 시간 00시다. 00시가 지나고 1분 뒤부터 전날을 마감으로 본다(자정 직전 체결이 봉에 반영되는 시간).
- 마감한 날마다 `daily_stats`에 한 행을 만든다. 마지막 행 다음 날부터, 행이 없으면 첫 체결일부터 어제까지 채운다. 만든 행은 고치지 않는다. 서버가 꺼져 있던 날도 다음 실행에서 채운다.
- 주별(월요일 시작)·월별 값은 일별 행을 묶어 계산한다.

| 컬럼 | 값 | 밀린 날 |
|---|---|---|
| `trade_volume`, `trade_amount` | 그날 전체 상품 일봉의 거래량·거래대금 합계. 체결이 없으면 0 | 일봉이 남아 있어 정확히 채운다 |
| `listed_stock_count` | 상장 상품 수 (거래 중·거래 중지, 삭제 제외) | `null` |
| `pending_listing_count` | 상장 심사 대기 건수 (`SUBMITTED`·`UNDER_REVIEW`, 삭제 제외) | `null` |
| `pending_inquiry_count` | 계정 문의 대기 건수 (접수·처리 중) | `null` |
| `pending_anomaly_count` | 미처리 이상 거래 건수 (`PENDING`·`REVIEWING`) | `null` |

- 상장 상품·처리 대기·미처리 이상 거래는 상태 변경 이력이 없어 지난 시점 값을 다시 셀 수 없다. 그래서 마감 뒤 첫 실행에서 센 값을 어제 행에만 넣고, 그보다 오래 밀린 날은 `null`로 둔다.
- 집계가 실패하면 로그를 남기고 다음 주기에 다시 시도한다.
