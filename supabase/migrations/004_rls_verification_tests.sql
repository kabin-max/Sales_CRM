-- ============================================================================
-- Digo Sales CRM - Migration 004: Automated Normalization & RBAC Invariants
-- ============================================================================
-- Safe to run on live or staging DB (read-only assertions, zero data changes).
-- For full RLS isolation tests across all 6 departments, run
-- supabase/tests/rls_department_matrix.sql inside a disposable transaction.
-- ============================================================================

DO $$
DECLARE
  v_p1 text;
  v_p2 text;
  v_dept_count int;
  v_perm_count int;
BEGIN
  -- Verify Nepal phone variations normalize identically
  v_p1 := public.normalize_phone('+977 984-1234567');
  v_p2 := public.normalize_phone('09841234567');
  IF v_p1 <> '9841234567' OR v_p1 <> v_p2 THEN
    RAISE EXCEPTION 'Phone normalization assertion failed: % vs %', v_p1, v_p2;
  END IF;

  -- Verify email normalization
  IF public.normalize_email('  CEO@DigoSolution.com ') <> 'ceo@digosolution.com' THEN
    RAISE EXCEPTION 'Email normalization assertion failed';
  END IF;

  -- Verify Phase 1 RBAC schema invariants when 005/006 are applied
  IF to_regclass('public.departments') IS NOT NULL THEN
    SELECT count(*) INTO v_dept_count FROM public.departments;
    IF v_dept_count < 6 THEN
      RAISE EXCEPTION 'Expected at least 6 seeded departments, found %', v_dept_count;
    END IF;

    IF public.legacy_role_to_department('accounts') <> 'finance'
       OR public.legacy_role_to_department('ops') <> 'support' THEN
      RAISE EXCEPTION 'Legacy role mapping assertion failed';
    END IF;

    SELECT count(*) INTO v_perm_count FROM public.permissions;
    IF v_perm_count < 25 THEN
      RAISE EXCEPTION 'Expected seeded permissions, found %', v_perm_count;
    END IF;
  END IF;
END $$;
