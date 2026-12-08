-- QA 시나리오 테스트에 필요한데 기본 seed에 없는 데이터를 채운다. 로컬과 운영(QA) DB에 같은 SQL을 쓴다.
-- Railway Postgres 콘솔(Data > Query)에 전체를 붙여 넣어 실행할 수 있게 DO 블록·변수 없이 일반 SQL 문으로만 쓴다.
-- 문마다 따로 실행해도 되고, 여러 번 실행해도 중복으로 만들지 않는다.
-- 실행할 때마다 시간에 따라 사라지는 상태(신규 상장 7일, 로그인 실패 횟수)를 되돌린다.
-- 기본 seed(motufail3 등)가 먼저 있어야 한다.
--
-- 1. 신규 상장 상품 QA0001: 상장일을 실행 시점 1일 전으로 맞춘다 (New 배지, TC-MKT-003)
-- 2. 일반 공지 8건: 사용자 공지가 11건을 넘게 해 페이지 이동을 확인한다 (TC-MKT-005)
-- 3. 중요 공지: 지금 게시 중인 중요 공지가 3건이 되도록 채운다 (상단 고정, 동시 3건 제한 TC-NTC-002)
-- 4. motufail4: 로그인 실패 4회 상태로 되돌린다. 비밀번호는 motufail3과 같다 (TC-AUTH-005·006)
--
-- 실행: 로컬은 `npm run db:seed:qa`, 운영은 Railway Postgres 콘솔에 이 파일 내용을 붙여 넣는다.

-- 1. 신규 상장 상품
INSERT INTO stocks (
  stock_code, sector_code, stock_name, summary, description, main_image_url, official_url,
  operator_name, listed_shares, base_price, price_tick_size, min_order_price, min_order_qty,
  listing_date, trade_status, create_date, modified_date
) VALUES (
  'QA0001', 1, 'QA신규상품', 'New 배지 확인용 신규 상장 상품',
  'QA에서 신규 상장(7일) 표시를 확인하기 위한 상품입니다.',
  'https://placehold.co/600x400?text=QA', 'https://qa-new.example.com',
  'QA운영사', 1000000, 5000, 100, 100, 1,
  now() - interval '1 day', 'ACTIVE', now(), now()
)
ON CONFLICT (stock_code) DO UPDATE
  SET listing_date = EXCLUDED.listing_date, modified_date = now();

-- 2. 일반 공지 8건 (제목이 같은 공지가 있으면 건너뛴다)
INSERT INTO notices (notice_type, status, title, content, is_important, post_start_date, create_date, modified_date)
SELECT 'ALL', 'POSTED', '[QA] 페이지 이동 확인용 공지 ' || i,
       'QA에서 공지 목록 페이지 이동을 확인하기 위한 공지입니다.', false,
       now() - i * interval '1 day', now(), now()
FROM generate_series(1, 8) AS i
WHERE NOT EXISTS (SELECT 1 FROM notices n WHERE n.title = '[QA] 페이지 이동 확인용 공지 ' || i);

-- 3. 중요 공지: 지금 게시 중인 중요 공지가 3건이 되도록 모자란 만큼만 만든다 (동시 최대 3건 정책을 넘지 않는다)
INSERT INTO notices (notice_type, status, title, content, is_important, post_start_date, post_end_date, create_date, modified_date)
SELECT 'ALL', 'POSTED',
       '[QA] 중요 공지 확인용 ' || to_char(now() AT TIME ZONE 'Asia/Seoul', 'MMDD-HH24MI') || '-' || i,
       'QA에서 중요 공지 상단 고정과 동시 3건 제한을 확인하기 위한 공지입니다. 30일 뒤 게시가 끝납니다.', true,
       now() - interval '1 hour', now() + interval '30 days', now(), now()
FROM generate_series(
  1,
  greatest(0, 3 - (
    SELECT count(*)::int FROM notices
    WHERE is_important AND status = 'POSTED' AND NOT is_deleted
      AND post_start_date <= now() AND (post_end_date IS NULL OR post_end_date > now())
  ))
) AS i;

-- 4. 로그인 실패 4회 계정 (없으면 만들고, 있으면 실패 4회·정상 상태로 되돌린다)
INSERT INTO users (login_id, password, email, nickname, birth_date, terms_agreed, privacy_agreed,
                   marketing_agreed, login_fail_count, create_date, modified_date)
SELECT 'motufail4', password, 'motufail4@case.motu.test', '실패4회', DATE '2000-01-01', true, true,
       false, 4, now(), now()
FROM users WHERE login_id = 'motufail3'
ON CONFLICT (login_id) DO UPDATE
  SET login_fail_count = 4, user_status = 'ACTIVE', modified_date = now();

INSERT INTO accounts (user_id, cash, create_date, modified_date)
SELECT user_id, 3000000, now(), now() FROM users WHERE login_id = 'motufail4'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO cash_ledgers (account_id, type, amount, balance_after, create_date)
SELECT a.account_id, 'DEPOSIT', 3000000, 3000000, now()
FROM accounts a JOIN users u ON u.user_id = a.user_id
WHERE u.login_id = 'motufail4'
  AND NOT EXISTS (SELECT 1 FROM cash_ledgers l WHERE l.account_id = a.account_id);

-- 확인용: 결과 요약
SELECT
  (SELECT to_char(listing_date AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') FROM stocks WHERE stock_code = 'QA0001') AS qa_stock_listed_kst,
  (SELECT count(*) FROM notices WHERE status = 'POSTED' AND NOT is_deleted AND post_start_date <= now()
     AND (post_end_date IS NULL OR post_end_date > now())) AS posted_notices,
  (SELECT count(*) FROM notices WHERE is_important AND status = 'POSTED' AND NOT is_deleted AND post_start_date <= now()
     AND (post_end_date IS NULL OR post_end_date > now())) AS important_notices,
  (SELECT login_fail_count || ' / ' || user_status FROM users WHERE login_id = 'motufail4') AS motufail4;
