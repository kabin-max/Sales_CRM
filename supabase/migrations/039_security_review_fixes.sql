-- =============================================================================
-- 039: security review fixes
--
-- 1. The handover helpers from 033 are internal: they run as SECURITY DEFINER
--    and (handover_open_items, handover_json) do not check the caller. 033 only
--    revoked them from PUBLIC, but Supabase's default privileges also grant
--    EXECUTE to anon and authenticated directly, so they stayed callable over
--    the API. The crm_* functions that use them run as the owner and still work.
-- 2. Offer / onboarding links are a candidate's only credential. Remove the
--    ones already saved in the email history (the hrms function no longer
--    saves them).
--
-- Deploy after 038. Idempotent.
-- =============================================================================

REVOKE ALL ON FUNCTION
  public.handover_open_items(uuid),
  public.handover_json(uuid),
  public.handover_can_manage(uuid),
  public.handover_is_valid_receiver(uuid, uuid)
FROM PUBLIC, anon, authenticated;

-- The RLS policies in 034 call this one as the signed-in user.
REVOKE ALL ON FUNCTION public.handover_department_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.handover_department_of(uuid) TO authenticated;

UPDATE public.hr_email_messages
SET subject = regexp_replace(subject, '[a-f0-9]{64,}', '[link removed]', 'gi'),
    body_text = regexp_replace(body_text, '[a-f0-9]{64,}', '[link removed]', 'gi')
WHERE subject ~* '[a-f0-9]{64,}' OR body_text ~* '[a-f0-9]{64,}';
