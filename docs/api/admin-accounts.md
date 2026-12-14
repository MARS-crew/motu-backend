# 관리자 계정

[← API 명세서 목차](README.md)

관리자 계정 목록·상세, 생성, 상태 변경(정상·정지), 관리자 비밀번호 변경입니다. 모두 **관리자** 토큰이 필요합니다.

- 화면: `[2차 개발]모투화면설계서.pptx`의 ADM-ACC-01 관리자 계정 목록, ADM-ACC-02 관리자 계정 생성·상태 변경, ADM-ACC-02-E01 본인 계정 정지 차단, ADM-ACC-02-E02 마지막 정상 관리자 정지 차단
- 모든 관리자 계정은 같은 ADMIN 권한을 갖는다. 운영자·최고 관리자 구분이나 역할 선택은 없다.

## 저장 위치

- 로그인 정보는 `users`(role=`ADMIN`)에, 관리자에게만 있는 값은 `admin_profiles`에 둔다.

| `admin_profiles` 컬럼 | 값 |
|---|---|
| `user_id` (PK) | 관리자 user_id |
| `name` | 관리자명. 동명이인 허용, 1~20자 |
| `duty` | 담당 업무(참고값). 선택, 50자 이내. 권한과 관계없다 |
| `password_change_required` | 임시 비밀번호 상태. 생성 시 true, 비밀번호를 바꾸면 false |

- 관리자에게 의미 없는 회원 정보는 비워 둔다. 닉네임·생년월일은 null, 약관 동의는 모두 false다.
- seed로 만든 관리자처럼 `admin_profiles` 행이 없는 관리자는 임시 비밀번호 상태가 아닌 것으로 본다.

## 관리자 접속 이력

화면 ADM-AUTH-01, 01-01, 01-E01. [로그인 API](auth.md#로그인)가 저장합니다. 조회 API는 아직 없습니다.

- 관리자 계정의 로그인 시도와 관리자 로그인에서 차단된 일반 회원의 시도를 남깁니다. 일반 회원의 비밀번호가 맞으면 `NOT_ADMIN`을 저장한 뒤 `403 AUTH_FORBIDDEN`을 반환합니다. 아이디가 없거나 일반 회원이 앱의 공용 로그인 경로를 사용하는 경우에는 이력을 생성하지 않습니다.
- 성공은 토큰을 발급할 때 남깁니다. 새 기기 확인이 필요하면 비밀번호 확인 단계가 아니라 확인을 마칠 때 남깁니다.

| `admin_login_histories` 컬럼 | 값 |
|---|---|
| `admin_id` | 로그인 시도 계정의 `users.user_id` (Prisma의 `userId`) |
| `result` | `SUCCESS` / `FAILURE` |
| `failure_reason` | 실패일 때만. `INVALID_PASSWORD`(5회째 오류로 잠긴 경우 포함) / `ACCOUNT_LOCKED` / `ACCOUNT_BLOCKED` / `ACCOUNT_WITHDRAWN` / `NOT_ADMIN` |
| `ip_address` | 접속 IP. 프록시를 거치면 `X-Forwarded-For` 맨 앞 값 |
| `user_agent` | 접속 기기 (User-Agent, 255자까지) |
| `create_date` | 시도 일시 |

## 관리자 계정 목록 (ADM-ACC-01)

`GET /api/admin/admin-accounts`

| 쿼리 | 설명 |
|------|------|
| `keyword` | 아이디·관리자명·이메일 일부 일치 (대소문자 무시). 관리자명이 없는 seed 관리자는 닉네임에서도 찾는다 |
| `status` | `ACTIVE` 정상 / `BLOCKED` 정지 / `LOCKED` 잠금(비밀번호 5회 실패). 비우면 전체 |
| `page`, `size` | 페이지(1부터), 한 페이지 건수(기본 10, 최대 50) |

응답: `items[]`, `page`, `size`, `totalCount`. 최근 생성순이다.

| 항목 필드 | 설명 |
|------|------|
| `userId`, `loginId` | 관리자 user_id, 아이디 |
| `name` | 관리자명. seed 관리자처럼 관리자명이 없으면 닉네임, 그것도 없으면 아이디 |
| `email`, `userStatus`, `duty` | 이메일, 계정 상태, 담당 업무(없으면 null) |
| `createDate`, `lastLoginDate` | 생성일시, 최근 로그인 일시(없으면 null) |

- 설계서 필터는 정상·정지만 있지만, 비밀번호를 5회 틀린 관리자는 잠금(`LOCKED`)이 되어 목록에 그대로 보인다.

## 관리자 계정 상세

`GET /api/admin/admin-accounts/:userId`. 목록 하단 상세 패널에 쓴다.

응답: 목록 항목 + 아래 값

| 필드 | 설명 |
|------|------|
| `passwordChangeRequired` | 임시 비밀번호 상태 (생성 후 아직 비밀번호를 바꾸지 않음) |
| `blockedReason`, `blockedDate` | 정지 계정의 가장 최근 정지 사유·처리일시. 정지가 아니거나 정지 기록이 없으면 null |

| 에러 | 상황 |
|------|------|
| 404 `ADMIN_ACCOUNT_NOT_FOUND` | 없거나 관리자가 아닌 user_id |

## 관리자 계정 생성

`POST /admin/admin-accounts` — `{ loginId, name, email, duty? }`

- 아이디는 회원가입과 같은 규칙(5~20자 영문 소문자·숫자), 이메일은 소문자로 저장한다.
- 임시 비밀번호(12자, 영문 대소문자·숫자·특수문자)를 만들어 등록 이메일로 보낸다. 메일을 보내지 못하면 계정도 만들지 않는다(`503 / MAIL_SEND_FAILED`).
- 관리자 활동 이력 `ADMIN_CREATE`에 아이디·관리자명·이메일·담당 업무를 남긴다. 임시 비밀번호는 남기지 않는다.

| 에러 | 상황 |
|---|---|
| 409 `LOGIN_ID_DUPLICATED` | 이미 쓰는 아이디 (회원·관리자 공통) |
| 409 `EMAIL_DUPLICATED` | 이미 쓰는 이메일 (회원·관리자 공통) |
| 503 `MAIL_SEND_FAILED` | 메일 발송 실패. 계정은 만들어지지 않으니 다시 시도한다 |

## 임시 비밀번호 상태

- 생성한 관리자는 메일로 받은 임시 비밀번호로 로그인한다. 로그인 API는 그대로다.
- 비밀번호를 바꾸기 전에는 비밀번호 변경 외의 관리자 API(`@Roles(ADMIN)`)가 모두 `403 / ADMIN_PASSWORD_CHANGE_REQUIRED`다. 로그인 응답의 `passwordChangeRequired`가 true면 화면은 로그인 직후 비밀번호 변경 화면으로 보낸다. 403은 이 분기를 건너뛰고 다른 API를 호출하는 경우를 막는 용도다.

## 관리자 비밀번호 변경

`PATCH /admin/admin-accounts/me/password` — `{ currentPassword, newPassword }`

- 로그인한 관리자 본인의 비밀번호를 바꾼다. 임시 비밀번호 상태에서도 호출할 수 있고, 성공하면 임시 비밀번호 상태가 풀린다. 응답 `data`는 null이다.
- 새 비밀번호는 회원 비밀번호 규칙(8~20자, 영문·숫자·특수문자 각 1개 이상)을 따른다.

| 에러 | 상황 |
|---|---|
| 400 `ADMIN_INVALID_CURRENT_PASSWORD` | 현재 비밀번호가 틀림 |
| 400 `ADMIN_SAME_PASSWORD` | 새 비밀번호가 현재 비밀번호와 같음 |

## 관리자 계정 상태 변경

`PATCH /admin/admin-accounts/:userId/status` — `{ status: ACTIVE | BLOCKED, reason }`

- 사유는 필수(1~200자)이고 관리자 활동 이력 `ADMIN_STATUS_CHANGE`의 사유에 남는다. 요약은 `정상 → 정지`처럼 남는다. 실패한 변경은 남기지 않는다.
- 정지하면 그 관리자의 로그인 세션(Refresh 토큰)을 모두 만료한다. 정지 계정은 로그인할 수 없고, 이미 받은 Access 토큰도 다음 요청부터 `ACCOUNT_BLOCKED`다.
- 정지 관리자가 맞는 비밀번호로 로그인하면 이 사유와 처리 시각을 정지 안내로 보여 준다([로그인](auth.md#로그인)).
- 정상으로 되돌리면 로그인 실패 횟수를 0으로 초기화한다.
- 관리자 둘이 동시에 서로를 정지해도 정상 관리자가 0명이 되지 않도록 관리자 행을 잠그고 처리한다.

| 에러 | 상황 | 화면 |
|---|---|---|
| 409 `ADMIN_ACCOUNT_SELF_BLOCK` | 본인 계정 정지 | ADM-ACC-02-E01 "본인 계정은 정지할 수 없습니다." |
| 409 `ADMIN_ACCOUNT_LAST_ACTIVE` | 정지하면 정상 관리자가 0명 | ADM-ACC-02-E02 "정상 관리자 계정은 최소 1개 이상 남아야 합니다." |
| 400 `ADMIN_ACCOUNT_STATUS_UNCHANGED` | 이미 그 상태 | |
| 404 `ADMIN_ACCOUNT_NOT_FOUND` | 관리자 계정이 아님 (일반 회원은 회원 상태 변경 API) | |

- 본인 정지이면서 마지막 정상 관리자인 경우 본인 정지 오류가 먼저다.
- 오류가 나면 화면은 상태·사유 입력값을 유지한다.
