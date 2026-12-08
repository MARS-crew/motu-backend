-- QA 시나리오 테스트에 필요한데 기본 seed에 없는 데이터를 채운다. 로컬과 운영(QA) DB에 같은 SQL을 쓴다.
-- 여러 번 실행해도 되고, 실행할 때마다 시간에 따라 사라지는 상태(신규 상장 7일, 로그인 실패 횟수)를 되돌린다.
-- 기본 seed(motuuser, motufail3 등)가 먼저 있어야 한다.
--
-- - 신규 상장 상품 QA0001: 상장일을 실행 시점 1일 전으로 맞춘다 (New 배지, TC-MKT-003)
-- - 일반 공지 8건: 사용자 공지가 11건을 넘게 해 페이지 이동을 확인한다 (TC-MKT-005)
-- - 중요 공지: 지금 게시 중인 중요 공지가 3건이 되도록 채운다 (상단 고정, 동시 3건 제한 TC-NTC-002)
-- - motufail4: 로그인 실패 4회 상태로 되돌린다. 비밀번호는 motufail3과 같다 (TC-AUTH-005·006)
--
-- 실행: 로컬은 `npm run db:seed:qa`, 운영은 Postgres 서비스에서 psql로 이 파일을 실행한다.
DO $$
DECLARE
  v_now timestamptz := now();
  v_important int;
  v_password text;
  v_user_id int;
  v_account_id int;
  i int;
BEGIN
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
    v_now - interval '1 day', 'ACTIVE', v_now, v_now
  )
  ON CONFLICT (stock_code) DO UPDATE
    SET listing_date = EXCLUDED.listing_date, modified_date = v_now;

  -- 2. 일반 공지 (제목이 같으면 건너뛴다)
  FOR i IN 1..8 LOOP
    INSERT INTO notices (notice_type, status, title, content, is_important, post_start_date, create_date, modified_date)
    SELECT 'ALL', 'POSTED', '[QA] 페이지 이동 확인용 공지 ' || i,
           'QA에서 공지 목록 페이지 이동을 확인하기 위한 공지입니다.', false,
           v_now - (i || ' days')::interval, v_now, v_now
    WHERE NOT EXISTS (SELECT 1 FROM notices WHERE title = '[QA] 페이지 이동 확인용 공지 ' || i);
  END LOOP;

  -- 3. 중요 공지: 지금 게시 중인 중요 공지가 3건이 되도록 (동시 최대 3건 정책을 넘지 않는다)
  SELECT count(*) INTO v_important FROM notices
  WHERE is_important AND status = 'POSTED' AND NOT is_deleted
    AND post_start_date <= v_now AND (post_end_date IS NULL OR post_end_date > v_now);
  FOR i IN 1..greatest(0, 3 - v_important) LOOP
    INSERT INTO notices (notice_type, status, title, content, is_important, post_start_date, post_end_date, create_date, modified_date)
    VALUES ('ALL', 'POSTED', '[QA] 중요 공지 확인용 ' || to_char(v_now AT TIME ZONE 'Asia/Seoul', 'MMDD') || '-' || i,
            'QA에서 중요 공지 상단 고정과 동시 3건 제한을 확인하기 위한 공지입니다. 30일 뒤 게시가 끝납니다.', true,
            v_now - interval '1 hour', v_now + interval '30 days', v_now, v_now);
  END LOOP;

  -- 4. 로그인 실패 4회 계정
  SELECT password INTO v_password FROM users WHERE login_id = 'motufail3';
  IF v_password IS NULL THEN
    RAISE EXCEPTION 'motufail3이 없습니다. 기본 seed를 먼저 실행하세요.';
  END IF;
  SELECT user_id INTO v_user_id FROM users WHERE login_id = 'motufail4';
  IF v_user_id IS NULL THEN
    INSERT INTO users (login_id, password, email, nickname, birth_date, terms_agreed, privacy_agreed,
                       marketing_agreed, login_fail_count, create_date, modified_date)
    VALUES ('motufail4', v_password, 'motufail4@case.motu.test', '실패4회', '2000-01-01', true, true,
            false, 4, v_now, v_now)
    RETURNING user_id INTO v_user_id;
    INSERT INTO accounts (user_id, cash, create_date, modified_date)
    VALUES (v_user_id, 3000000, v_now, v_now)
    RETURNING account_id INTO v_account_id;
    INSERT INTO cash_ledgers (account_id, type, amount, balance_after, create_date)
    VALUES (v_account_id, 'DEPOSIT', 3000000, 3000000, v_now);
  ELSE
    UPDATE users SET login_fail_count = 4, user_status = 'ACTIVE', modified_date = v_now
    WHERE user_id = v_user_id;
  END IF;

  RAISE NOTICE 'QA seed 완료: 신규 상장 QA0001, 일반 공지 8건, 중요 공지 % 건 추가, motufail4 실패 4회',
    greatest(0, 3 - v_important);
END $$;
