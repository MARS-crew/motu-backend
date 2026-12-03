# 주문 체결·목표가 Expo 푸시

[← API 목차](README.md)

이슈 #138. ORDER/PRICE만 휴대폰 푸시 대상이다. 임시저장 만료 안내는 제외한다. 기존 [앱 내 알림](notifications.md)과 [수신 설정](notification-settings.md)은 유지한다.

## 설정·배포

| 환경 변수          | 설명                                                      |
| ------------------ | --------------------------------------------------------- |
| PUSH_DELIVERY_MODE | 기본 off. expo일 때만 발송 대기 생성·워커·외부 요청 실행  |
| EXPO_PROJECT_ID    | EAS projectId UUID. 등록 API 사용 시 필요                 |
| EXPO_ACCESS_TOKEN  | Expo enhanced push security 접근 토큰. expo 모드에서 필수 |

새 add_expo_push 마이그레이션·Prisma Client 생성이 필요하다. 의존성 추가 없이 Expo 고정 HTTPS API를 호출한다. Android FCM v1·iOS APNs 자격 증명은 EAS에 준비하고 enhanced push security도 활성화한다. 접근 토큰을 EXPO_PUBLIC_ 변수나 앱에 넣지 않는다.

Railway 기존 Server의 5초 주기 작업과 PostgreSQL 대기 기록을 사용한다. Redis는 필요하지 않으며 서버가 실행 중이어야 한다. 여러 서버는 SKIP LOCKED와 30초 lease로 작업을 선점한다.

off에서는 모의 성공을 기록하지 않고 앱 내 이력만 저장한다. 기존 대기 작업도 일시 중지하며 재개 후 유효기간을 확인한다. 활성화 시 과거 알림을 일괄 발송하지 않는다. 이번 검증은 운영 환경 변수·DB를 변경하지 않는다.

## 기기 등록·해제

활성 USER Bearer 인증이 필요하다. 회원 ID는 요청으로 받지 않는다.

### PUT /api/users/me/push-installations/{installationId}

설치별로 생성·보관한 UUID를 사용한다. OS 권한 허용 후 getExpoPushTokenAsync({ projectId })로 받은 토큰을 등록한다.

```json
{
  "expoPushToken": "ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
  "platform": "android",
  "projectId": "11111111-1111-4111-8111-111111111111",
  "refreshToken": "현재 로그인에서 발급받은 최신 refreshToken"
}
```

- platform: android/ios만 허용. native FCM 토큰은 받지 않는다.
- projectId: 서버 프로젝트와 일치해야 한다.
- refreshToken: JWT와 같은 본인의 유효 세션을 증명한다. 등록 테이블·응답·로그에 원문을 남기지 않는다.
- 응답 data: `{ installationId, isActive, version }`. 기기 토큰·회원 ID·Refresh 토큰은 응답하지 않는다.
- 같은 설치·회원·토큰·세션·플랫폼의 반복 등록은 버전을 유지한다. 토큰 갱신·새 로그인·계정 전환·다시 활성화는 버전을 올리고 이전 작업을 무효화한다.
- 다른 회원이 활성 상태로 등록한 installationId는 409 PUSH_INSTALLATION_IN_USE로 거절하며 기존 등록을 변경하지 않는다. 정상 계정 전환은 기존 계정에서 설치 DELETE·로그아웃 후 새 계정에서 PUT 순서다. 해제된 설치는 새 계정으로 재등록할 수 있다.
- 같은 Expo 토큰이 다른 설치 ID에 등록되면 이전 설치를 해제한다. 늦은 이전 계정의 DELETE는 새 계정 등록을 해제하지 못한다.
- 등록은 공통 advisory 잠금 → 회원 행 잠금 → 최신 세션 확인 → 기기 갱신 순서로 처리한다.
- 등록용 advisory 잠금은 모든 등록 요청을 직렬화한다. 현재 낮은 등록 빈도에서는 유지하며, 확장 시 설치 ID·토큰 이동의 경합 보호를 함께 검토한다.

### DELETE /api/users/me/push-installations/{installationId}

성공 204. 본인 설치만 해제하고 다른 기기는 유지한다. 이미 해제한 본인 설치도 다시 해제 가능하다. 다른 회원·없는 ID는 같은 404다.

로그아웃 전 설치 DELETE 후 기존 POST /api/auth/logout을 호출한다. 해제 요청을 놓쳐도 서버는 연결된 Refresh 세션이 폐기·만료되면 발송하지 않는다. 비밀번호 재설정·전체 세션 폐기·탈퇴도 세션/회원 검사로 차단한다.

Refresh 회전은 이전 토큰 폐기·새 토큰 저장·기기 FK 이동을 같은 트랜잭션으로 처리한다. 로그인/재발급 응답 형식은 유지하며 정상 회전만으로 등록 버전을 올리지 않는다. 회전과 등록이 겹쳐 거절되면 최신 Refresh 토큰으로 재등록한다.
등록 본문의 세션 불일치는 409 PUSH_INVALID_SESSION이다. Access 토큰 만료에 대한 401 재발급 처리와 구분하고, 진행 중인 재발급 완료 후 최신 Refresh 토큰으로 요청 본문을 새로 만든다. 같은 본문으로 자동 재발급·재등록을 반복하지 않는다.

## 발송·결과 처리

새 앱 내 ORDER/PRICE 알림과 기기별 발송 대기를 같은 트랜잭션에 저장한다. 체결·감지 롤백 시 함께 취소한다. 외부 네트워크 요청은 커밋 후 실행한다.

- 기존 이벤트 유일성과 notificationId+installationId 유일성으로 대기 중복 생성을 막는다.
- 대상 기기는 알림 생성 시 결정하며 이후 등록한 기기에 과거 알림을 보내지 않는다.
- 이번 구현의 발송 유효기간은 이벤트 발생부터 15분이다.
- 발송·재시도 직전에 최신 기기 버전·회원·등록 세션·수신 설정을 확인한다. 전체 OFF·한국 야간 21:00~08:00 미동의·비활성 회원·세션 폐기·기기 변경·유효기간 경과는 SKIPPED다. 야간 차단 건을 다음 날 아침에 예약 발송하지 않는다.
- 본문은 기존 알림 문구, data는 notificationId/type/stockId다. Android channelId는 motu-trading이며 앱에서 같은 채널을 생성해야 한다.
- 외부 요청 동안 DB 잠금을 유지하지 않는다. 이미 Expo에 넘긴 푸시를 설정 OFF·로그아웃으로 회수하거나 OS 표시 시각을 보장할 수는 없다.

| 상태               | 의미                                                        |
| ------------------ | ----------------------------------------------------------- |
| PENDING            | 발송 대기/명시적 일시 오류 재시도                           |
| SENDING            | 선점 후 전송 중                                             |
| RECEIPT / CHECKING | Expo ticket 접수 후 receipt 대기/조회 중                    |
| ACCEPTED           | FCM/APNs 접수. 단말 표시·사용자 읽음이 아님                 |
| SKIPPED            | 기기·세션·수신 정책·유효기간에 의해 미발송                  |
| FAILED             | 영구 오류 또는 재시도 한도 도달                             |
| UNKNOWN            | 타임아웃·발송 중 서버 종료·receipt 기한 경과 등 결과 불명확 |

push_delivery_results에 요청 전 REQUESTED, 이후 SEND/RECEIPT별 결과·시각·오류 코드·receipt ID를 보존한다. 인증 키·기기 토큰·본문·공급자 원문 오류는 저장하지 않는다. 관리자 조회·강제 재발송 API는 이번 범위에 없다.

- 발송 요청 단계의 HTTP 429/5xx·명시적 일시 오류는 지수 간격으로 최대 5회·15분 유효기간 내 재시도한다.
- 전송 타임아웃·해석 불가 응답·SENDING lease 만료는 UNKNOWN이며 자동 재발송하지 않는다.
- ticket 후 15분에 receipt 조회. 미도착 또는 RECEIPT_NETWORK_ERROR 조회 통신 장애만 15분 간격으로 최대 23시간까지 다시 확인하며 원문을 재발송하지 않는다. 조회 중 서버가 종료되면 다시 조회한다.
- receipt의 MessageRateExceeded 등 오류 결과는 FAILED로 종료하고 재조회·원문 재발송하지 않는다. 발송 요청 단계의 제한 재시도와 구분한다. 확정 결과를 얻지 못한 채 조회 기한이 지난 경우만 UNKNOWN(RECEIPT_EXPIRED)으로 정리한다.
- DeviceNotRegistered는 해당 버전의 등록만 해제한다. 응답 대기 중 토큰이 갱신됐다면 새 등록은 보존한다.
- 결과 DB 저장 실패 시 외부 요청을 반복하지 않고 결과 반영만 최대 3회 시도한다. 계속 실패하면 남은 선점 기록은 이후 UNKNOWN으로 정리한다.
- 단말 표시를 exactly-once로 보장하지 않는다. 프론트도 notificationId로 중복 이벤트를 처리한다.

## 프론트 연결

1. Expo SDK 57 호환 expo-notifications·config plugin·EAS projectId·플랫폼 자격 증명과 개발 빌드를 준비한다.
2. 임시 Zustand 설정을 기존 GET/PATCH 수신 설정 API의 TanStack Query로 교체한다. 서버 nightPushEnabled와 프론트 isNightPushEnabled를 매핑한다.
3. Android motu-trading 채널 생성 → OS 권한 확인 → Expo 토큰 획득 → 본인 PUT.
4. 로그인·세션 복원·토큰 변경·계정 전환 시 등록한다. 등록 실패로 로그인 자체를 실패시키지 않는다.
5. 수신 시 ['notifications'] 목록·미확인 수를 갱신한다. 수신만으로 읽음 처리하지 않는다.
6. 클릭·앱 최초 실행은 세션 복원 후 notificationId를 확인해 화면을 연결하고 기존 읽음 API를 사용한다.
7. OS 권한과 서버 수신 동의는 별개로 표시하며 로그아웃 시 현재 설치를 해제한다.

## 오류

400 BAD_REQUEST(UUID·토큰·플랫폼·본문/추가 필드), 400 PUSH_PROJECT_MISMATCH, 409 PUSH_INVALID_SESSION, 409 PUSH_INSTALLATION_IN_USE, 404 PUSH_INSTALLATION_NOT_FOUND, 503 PUSH_NOT_CONFIGURED. 공통 401/403 인증·계정·권한 규칙도 적용한다.

## 검증

`npm run db:generate` → `npm run build` → `node scripts/verify-expo-push.mjs`.

localhost 일회용 DB·임시 저장소·서버 두 개·모의 공급자를 사용하고 종료 시 정리한다. 실제 Expo·SMS·메일 발송이나 기존 로컬/운영 DB 변경은 없다.

실제 폰 검증은 EAS 자격 증명과 개발 빌드를 준비한 별도 환경에서 진행한다. 로컬 DB 마이그레이션 적용 후 Swagger 로그인·등록, 실제 체결·목표가 이벤트를 발생시켜 앱 내 이력·push_deliveries·push_delivery_results·폰 표시를 각각 확인한다. 자격 증명 없이 저장만 성공한 것을 실제 수신 성공으로 판단하지 않는다.

공식 문서: [발송·receipt](https://docs.expo.dev/push-notifications/sending-notifications/), [SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/).
