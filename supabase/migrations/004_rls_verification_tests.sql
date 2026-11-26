-- ============================================================================
-- Digo Sales CRM - Migration 004: Automated Normalization & Immutability Checks
-- ============================================================================

DO $$
DECLARE
  v_p1 text;
  v_p2 text;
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
END $$;
