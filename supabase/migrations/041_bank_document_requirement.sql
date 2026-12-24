-- =============================================================================
-- 041 — Bank document from new hires
--
-- New hires upload a document that proves their bank account during onboarding.
-- HR checks it against the typed details before Finance pays anyone. HR can make
-- it optional in the onboarding document settings.
--
-- Deploy after 028, together with redeploying the `hrms` function. Idempotent.
-- =============================================================================

INSERT INTO public.hr_document_requirements (doc_type, label, description, required, sensitive, sort_order)
VALUES ('bank_document', 'Bank document', 'Cheque leaf, passbook page or bank letter showing your name and account number.', true, true, 25)
ON CONFLICT (doc_type) DO NOTHING;
