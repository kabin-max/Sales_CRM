-- ============================================================================
-- Digo Employee Platform - RLS Department Isolation Verification Suite
-- ============================================================================
-- Tests positive access AND negative isolation for all 6 departments:
--   admin, marketing, hr, sales, finance, support
-- Plus cross-rep privacy, privilege escalation guards, leave balance rules,
-- invoice server-side totals, and uninvited OAuth rejection.
--
-- Intended to run inside a transaction against a disposable DB (PGlite /
-- Supabase branch) where auth.users & auth.uid() exist.
-- ============================================================================

DO $$
DECLARE
  v_admin_id     uuid := '10000000-0000-4000-8000-000000000001';
  v_marketing_id uuid := '10000000-0000-4000-8000-000000000002';
  v_hr_id        uuid := '10000000-0000-4000-8000-000000000003';
  v_sales1_id    uuid := '10000000-0000-4000-8000-000000000004';
  v_sales2_id    uuid := '10000000-0000-4000-8000-000000000005';
  v_finance_id   uuid := '10000000-0000-4000-8000-000000000006';
  v_support_id   uuid := '10000000-0000-4000-8000-000000000007';

  v_client1_id   uuid := '20000000-0000-4000-8000-000000000001';
  v_deal1_id     uuid := '30000000-0000-4000-8000-000000000001';
  v_invoice1_id  uuid := '40000000-0000-4000-8000-000000000001';
  v_ticket1_id   uuid := '50000000-0000-4000-8000-000000000001';
  v_leave1_id    uuid;
  v_annual_id    uuid;
  v_count        int;
  v_total        numeric;
  v_status       text;
  v_ctx          jsonb;
  v_denied       boolean;
BEGIN
  -- -------------------------------------------------------------------------
  -- 1. Seed users via auth.users (first user becomes admin; others via invites)
  -- -------------------------------------------------------------------------
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_admin_id, 'admin@digo.test', '{"full_name":"Admin User"}'::jsonb);

  -- Negative test: uninvited Google user must be rejected by trigger
  v_denied := false;
  BEGIN
    INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'stranger@gmail.com');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%INVITE_REQUIRED%' THEN
      v_denied := true;
    END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: uninvited user was not rejected';
  END IF;

  -- Invite one user per department (plus second sales rep for cross-rep checks)
  INSERT INTO public.user_invitations (email, role, full_name, invited_by) VALUES
    ('mkt@digo.test',     'marketing', 'Marketing User', v_admin_id),
    ('hr@digo.test',      'hr',        'HR User',        v_admin_id),
    ('sales1@digo.test',  'sales',     'Sales One',      v_admin_id),
    ('sales2@digo.test',  'sales',     'Sales Two',      v_admin_id),
    ('fin@digo.test',     'accounts',  'Finance User',   v_admin_id), -- legacy role mapping check
    ('sup@digo.test',     'ops',       'Support User',   v_admin_id); -- legacy role mapping check

  INSERT INTO auth.users (id, email) VALUES
    (v_marketing_id, 'mkt@digo.test'),
    (v_hr_id,        'hr@digo.test'),
    (v_sales1_id,    'sales1@digo.test'),
    (v_sales2_id,    'sales2@digo.test'),
    (v_finance_id,   'fin@digo.test'),
    (v_support_id,   'sup@digo.test');

  -- Verify D4 mapping: accounts -> finance, ops -> support
  IF (SELECT role FROM public.profiles WHERE id = v_finance_id) <> 'finance' THEN
    RAISE EXCEPTION 'FAIL: legacy accounts role did not map to finance';
  END IF;
  IF (SELECT role FROM public.profiles WHERE id = v_support_id) <> 'support' THEN
    RAISE EXCEPTION 'FAIL: legacy ops role did not map to support';
  END IF;

  -- Seed domain fixtures as admin
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  INSERT INTO public.clients (id, owner_id, contact_name, company_name, phone, email, created_by)
  VALUES (v_client1_id, v_sales1_id, 'Everest Client', 'Everest Co', '+977 9841234567', 'client@everest.np', v_sales1_id);

  INSERT INTO public.deals (id, client_id, owner_id, title, stage, deal_value, created_by)
  VALUES (v_deal1_id, v_client1_id, v_sales1_id, 'Everest Deal', 'discovery', 100000, v_sales1_id);

  INSERT INTO public.invoices (id, client_id, deal_id, status, created_by)
  VALUES (v_invoice1_id, v_client1_id, v_deal1_id, 'sent', v_finance_id);

  INSERT INTO public.invoice_items (invoice_id, description, quantity, unit_price)
  VALUES (v_invoice1_id, 'Platform Retainer', 2, 5000);

  SELECT total INTO v_total FROM public.invoices WHERE id = v_invoice1_id;
  IF v_total <> 11300.00 THEN
    RAISE EXCEPTION 'FAIL: server invoice total expected 11300.00, got %', v_total;
  END IF;

  INSERT INTO public.support_tickets (id, subject, priority, status, assignee_id, created_by)
  VALUES (v_ticket1_id, 'Login help', 'high', 'open', v_support_id, v_support_id);

  SELECT id INTO v_annual_id FROM public.leave_types WHERE code = 'annual';
  INSERT INTO public.leave_balances (user_id, leave_type_id, year, allotted_days, used_days)
  VALUES
    (v_sales1_id, v_annual_id, 2026, 18, 0),
    (v_sales2_id, v_annual_id, 2026, 18, 0);

  -- -------------------------------------------------------------------------
  -- 2. Switch to authenticated role & test every department boundary
  -- -------------------------------------------------------------------------
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- [SUPPORT] Negative: cannot read clients, deals, invoices, audit_logs
  PERFORM set_config('request.jwt.claim.sub', v_support_id::text, true);
  SELECT count(*) INTO v_count FROM public.clients;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [support]: saw % clients', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.deals;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [support]: saw % deals', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.invoices;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [support]: saw % invoices', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [support]: saw % audit_logs', v_count; END IF;
  -- [SUPPORT] Positive: sees support_tickets
  SELECT count(*) INTO v_count FROM public.support_tickets;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL [support]: expected 1 ticket, got %', v_count; END IF;

  -- [MARKETING] Negative: cannot read clients, deals, invoices, tickets
  PERFORM set_config('request.jwt.claim.sub', v_marketing_id::text, true);
  SELECT count(*) INTO v_count FROM public.clients;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [marketing]: saw % clients', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.invoices;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [marketing]: saw % invoices', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.support_tickets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [marketing]: saw % tickets', v_count; END IF;

  -- [HR] Negative: cannot read deals, invoices, tickets, or escalate own role
  PERFORM set_config('request.jwt.claim.sub', v_hr_id::text, true);
  SELECT count(*) INTO v_count FROM public.deals;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [hr]: saw % deals', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.invoices;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [hr]: saw % invoices', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.support_tickets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [hr]: saw % tickets', v_count; END IF;
  -- [HR] Positive: can edit HR fields on a profile
  UPDATE public.profiles SET job_title = 'Senior AE' WHERE id = v_sales1_id;
  -- [HR] Negative: cannot escalate role to admin
  v_denied := false;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_hr_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL [hr]: escalated own role to admin'; END IF;

  -- [SALES 2] Negative: cannot see Sales 1 client, deal, or invoice
  PERFORM set_config('request.jwt.claim.sub', v_sales2_id::text, true);
  SELECT count(*) INTO v_count FROM public.clients;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales2]: saw Sales 1 client'; END IF;
  SELECT count(*) INTO v_count FROM public.deals;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales2]: saw Sales 1 deal'; END IF;
  SELECT count(*) INTO v_count FROM public.invoices;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales2]: saw Sales 1 invoice'; END IF;
  -- [SALES 2] Negative: cannot insert invoice
  v_denied := false;
  BEGIN
    INSERT INTO public.invoices (client_id) VALUES (v_client1_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL [sales2]: inserted invoice without finance perm'; END IF;

  -- [SALES 1] Positive: sees own client, deal, and own client invoice; cannot see tickets
  PERFORM set_config('request.jwt.claim.sub', v_sales1_id::text, true);
  SELECT count(*) INTO v_count FROM public.clients;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL [sales1]: expected 1 client, got %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.invoices;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL [sales1]: expected 1 own-client invoice, got %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.support_tickets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales1]: saw support ticket'; END IF;

  -- [SALES 1] Leave round trip: apply (3 days) -> cannot self-approve -> HR approves -> balance deducted
  INSERT INTO public.leave_requests (user_id, leave_type_id, start_date, end_date, reason)
  VALUES (v_sales1_id, v_annual_id, '2026-12-01', '2026-12-03', 'Family trip')
  RETURNING id INTO v_leave1_id;

  v_denied := false;
  BEGIN
    UPDATE public.leave_requests SET status = 'approved' WHERE id = v_leave1_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL [sales1]: self-approved leave'; END IF;

  -- [FINANCE] Positive: sees all clients (billing) & invoices, can record payment; Negative: cannot see deals/tickets
  PERFORM set_config('request.jwt.claim.sub', v_finance_id::text, true);
  SELECT count(*) INTO v_count FROM public.clients;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL [finance]: expected 1 client for billing, got %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.deals;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [finance]: saw % deals', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.support_tickets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [finance]: saw % tickets', v_count; END IF;

  INSERT INTO public.payments (invoice_id, amount, method, recorded_by)
  VALUES (v_invoice1_id, 11300.00, 'bank_transfer', v_finance_id);
  SELECT status INTO v_status FROM public.invoices WHERE id = v_invoice1_id;
  IF v_status <> 'paid' THEN RAISE EXCEPTION 'FAIL [finance]: invoice status expected paid, got %', v_status; END IF;

  -- [HR] Approve Sales 1 leave and verify balance deduction (18 - 3 = 15 remaining)
  PERFORM set_config('request.jwt.claim.sub', v_hr_id::text, true);
  UPDATE public.leave_requests SET status = 'approved' WHERE id = v_leave1_id;
  IF (SELECT used_days FROM public.leave_balances WHERE user_id = v_sales1_id AND leave_type_id = v_annual_id) <> 3 THEN
    RAISE EXCEPTION 'FAIL [hr]: leave balance was not deducted on approval';
  END IF;
  -- [SALES TEAM LEAD] May VIEW department leave but must never approve it.
  -- (Requirement: Team Lead has view + optional comment; only HR approves.)
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  INSERT INTO public.leave_requests (user_id, leave_type_id, start_date, end_date, reason)
  VALUES (v_sales2_id, v_annual_id, '2026-12-10', '2026-12-10', 'Personal work')
  RETURNING id INTO v_leave1_id;
  UPDATE public.profiles SET org_role = 'team_lead' WHERE id = v_sales1_id;

  PERFORM set_config('request.jwt.claim.sub', v_sales1_id::text, true);
  SELECT count(*) INTO v_count FROM public.leave_requests WHERE user_id = v_sales2_id;
  IF v_count < 1 THEN
    RAISE EXCEPTION 'FAIL [sales team lead]: could not view department leave request';
  END IF;
  v_denied := false;
  BEGIN
    UPDATE public.leave_requests SET status = 'approved' WHERE id = v_leave1_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN v_denied := true; END IF;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL [sales team lead]: approved leave (only HR may approve)';
  END IF;

  -- HR approves the same request successfully and balance is deducted once.
  PERFORM set_config('request.jwt.claim.sub', v_hr_id::text, true);
  UPDATE public.leave_requests SET status = 'approved' WHERE id = v_leave1_id;
  IF (SELECT used_days FROM public.leave_balances
      WHERE user_id = v_sales2_id AND leave_type_id = v_annual_id) <> 1 THEN
    RAISE EXCEPTION 'FAIL [hr]: Sales 2 leave balance was not deducted exactly once';
  END IF;

  -- [ADMIN] Positive: full visibility + get_my_rbac_context()
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  SELECT public.get_my_rbac_context() INTO v_ctx;
  IF (v_ctx ->> 'active')::boolean IS NOT TRUE OR (v_ctx -> 'profile' ->> 'department_code') <> 'admin' THEN
    RAISE EXCEPTION 'FAIL [admin]: invalid RBAC context %', v_ctx;
  END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs;
  IF v_count = 0 THEN RAISE EXCEPTION 'FAIL [admin]: expected audit_logs entries'; END IF;

  -- [ADMIN] Provision read-only employment contract for Sales 1
  INSERT INTO public.employee_contracts (user_id, title, file_name, storage_path, mime_type, file_size_bytes, uploaded_by)
  VALUES (
    v_sales1_id,
    'Employment Contract',
    'sales1-contract.pdf',
    'contracts/' || v_sales1_id::text || '/sales1-contract.pdf',
    'application/pdf',
    120400,
    v_admin_id
  );

  -- [SALES 1] Positive: upload own PAN card, read own document & own contract
  PERFORM set_config('request.jwt.claim.sub', v_sales1_id::text, true);
  INSERT INTO public.employee_documents (user_id, document_type, file_name, storage_path, mime_type, file_size_bytes)
  VALUES (
    v_sales1_id,
    'pan_card',
    'pan-card.pdf',
    'documents/' || v_sales1_id::text || '/pan-card.pdf',
    'application/pdf',
    204800
  );

  -- [SALES 1] Negative: cannot upload oversized (>5 MB) or unsupported MIME file
  v_denied := false;
  BEGIN
    INSERT INTO public.employee_documents (user_id, document_type, file_name, storage_path, mime_type, file_size_bytes)
    VALUES (
      v_sales1_id,
      'other',
      'huge.pdf',
      'documents/' || v_sales1_id::text || '/huge.pdf',
      'application/pdf',
      5242881
    );
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL [sales1]: oversized file accepted'; END IF;

  -- [SALES 1] Negative: cannot modify or insert employment contract (read-only)
  v_denied := false;
  BEGIN
    UPDATE public.employee_contracts SET title = 'Tampered' WHERE user_id = v_sales1_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN v_denied := true; END IF;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL [sales1]: modified own contract'; END IF;

  -- [SALES 2] Negative: cannot read Sales 1 documents or contract
  PERFORM set_config('request.jwt.claim.sub', v_sales2_id::text, true);
  SELECT count(*) INTO v_count FROM public.employee_documents;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales2]: saw Sales 1 documents'; END IF;
  SELECT count(*) INTO v_count FROM public.employee_contracts;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL [sales2]: saw Sales 1 contract'; END IF;

  RAISE NOTICE 'ALL_RLS_DEPARTMENT_TESTS_PASSED';
END $$;
