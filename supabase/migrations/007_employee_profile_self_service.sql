-- ============================================================================
-- Digo Employee Platform - Migration 007: Employee Documents, Contracts & Private Storage
-- ============================================================================
-- Adds missing backend support for /me/profile self-service:
--   1. Private storage bucket `employee-files` (no public URLs, 5 MB limit,
--      PDF/JPG/PNG MIME & extension enforcement, per-employee folder RLS).
--   2. `public.employee_documents` (employee-owned uploads such as PAN card,
--      server-validated file type/size/path, replace support).
--   3. `public.employee_contracts` (strictly read-only for employees; only
--      Admin / employee.manage can upload or update contracts).
--
-- Existing tables (`profiles`, `daily_progress_logs`, `sales_targets`,
-- `employee_targets`, `leave_types`, `leave_balances`, `leave_requests`) are
-- reused without modification.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Employee Documents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  document_type text NOT NULL CHECK (
    document_type IN (
      'pan_card',
      'citizenship',
      'passport',
      'academic_certificate',
      'bank_details',
      'other'
    )
  ),
  file_name text NOT NULL CHECK (
    char_length(trim(file_name)) BETWEEN 1 AND 255
    AND trim(file_name) ~* '\.(pdf|jpe?g|png)$'
  ),
  storage_path text NOT NULL CHECK (
    storage_path ~ ('^documents/' || user_id::text || '/[A-Za-z0-9._-]+$')
  ),
  mime_type text NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
  ),
  file_size_bytes int NOT NULL CHECK (
    file_size_bytes > 0 AND file_size_bytes <= 5242880
  ),
  status text CHECK (
    status IS NULL OR status IN ('pending', 'verified', 'rejected')
  ),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_documents_user
  ON public.employee_documents (user_id, uploaded_at DESC);

-- Prevent non-privileged employees from changing document ownership or forging
-- verification status when uploading or replacing a document.
CREATE OR REPLACE FUNCTION public.tg_employee_documents_protect()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() OR public.has_permission('employee.manage') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Employees can only upload documents to their own profile';
    END IF;
    IF NEW.status IS NOT NULL THEN
      RAISE EXCEPTION 'Employees cannot set document verification status';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Document owner cannot be changed';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only Admin or HR can change document status';
    END IF;
    -- When replacing a file that already carried a status, reset to pending review
    IF NEW.storage_path IS DISTINCT FROM OLD.storage_path THEN
      NEW.uploaded_at := now();
      IF OLD.status IS NOT NULL THEN
        NEW.status := 'pending';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_employee_documents_protect ON public.employee_documents;
CREATE TRIGGER trg_employee_documents_protect
  BEFORE INSERT OR UPDATE ON public.employee_documents
  FOR EACH ROW EXECUTE FUNCTION public.tg_employee_documents_protect();

-- ---------------------------------------------------------------------------
-- 2. Employment Contracts (Read-Only for Employees)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL DEFAULT 'Employment Contract' CHECK (char_length(trim(title)) >= 2),
  file_name text NOT NULL CHECK (
    char_length(trim(file_name)) BETWEEN 1 AND 255
    AND trim(file_name) ~* '\.(pdf|jpe?g|png)$'
  ),
  storage_path text NOT NULL CHECK (
    storage_path ~ ('^contracts/' || user_id::text || '/[A-Za-z0-9._-]+$')
  ),
  mime_type text NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
  ),
  file_size_bytes int NOT NULL CHECK (
    file_size_bytes > 0 AND file_size_bytes <= 5242880
  ),
  effective_from date,
  effective_to date,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_contracts_dates_check CHECK (
    effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from
  )
);

CREATE INDEX IF NOT EXISTS idx_employee_contracts_user
  ON public.employee_contracts (user_id);

-- ---------------------------------------------------------------------------
-- 3. Row-Level Security & Table Privileges
-- ---------------------------------------------------------------------------
ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_contracts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_documents_select ON public.employee_documents;
CREATE POLICY employee_documents_select ON public.employee_documents
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR (
      public.is_active_user()
      AND public.has_permission('profile.view_own')
      AND user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS employee_documents_insert ON public.employee_documents;
CREATE POLICY employee_documents_insert ON public.employee_documents
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR (
      public.is_active_user()
      AND public.has_permission('profile.view_own')
      AND user_id = auth.uid()
      AND status IS NULL
    )
  );

DROP POLICY IF EXISTS employee_documents_update ON public.employee_documents;
CREATE POLICY employee_documents_update ON public.employee_documents
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR (
      public.is_active_user()
      AND public.has_permission('profile.view_own')
      AND user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR (
      public.is_active_user()
      AND public.has_permission('profile.view_own')
      AND user_id = auth.uid()
    )
  );

-- Employment contracts: employees can ONLY read their own row; writes restricted to Admin / employee.manage
DROP POLICY IF EXISTS employee_contracts_select ON public.employee_contracts;
CREATE POLICY employee_contracts_select ON public.employee_contracts
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR (
      public.is_active_user()
      AND public.has_permission('profile.view_own')
      AND user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS employee_contracts_write ON public.employee_contracts;
CREATE POLICY employee_contracts_write ON public.employee_contracts
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR public.has_permission('employee.manage'));

DROP POLICY IF EXISTS employee_contracts_update ON public.employee_contracts;
CREATE POLICY employee_contracts_update ON public.employee_contracts
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR public.has_permission('employee.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('employee.manage'));

GRANT SELECT, INSERT, UPDATE ON public.employee_documents, public.employee_contracts TO authenticated;
REVOKE DELETE ON public.employee_documents, public.employee_contracts FROM anon, authenticated;

-- Attach updated_at and append-only audit triggers
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['employee_documents', 'employee_contracts']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_updated_at_%I ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();',
      tbl, tbl
    );
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_append_audit_log();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Private Supabase Storage Bucket & Object Policies (Guarded if storage schema exists)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'employee-files',
      'employee-files',
      false,
      5242880, -- 5 MB
      ARRAY['application/pdf', 'image/jpeg', 'image/png']
    )
    ON CONFLICT (id) DO UPDATE SET
      public = false,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png'];
  END IF;

  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS employee_docs_storage_select ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_docs_storage_select ON storage.objects
        FOR SELECT TO authenticated
        USING (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'documents'
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS employee_docs_storage_insert ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_docs_storage_insert ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'documents'
          AND lower(storage.extension(name)) IN ('pdf', 'jpg', 'jpeg', 'png')
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS employee_docs_storage_update ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_docs_storage_update ON storage.objects
        FOR UPDATE TO authenticated
        USING (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'documents'
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
        WITH CHECK (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'documents'
          AND lower(storage.extension(name)) IN ('pdf', 'jpg', 'jpeg', 'png')
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS employee_docs_storage_delete ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_docs_storage_delete ON storage.objects
        FOR DELETE TO authenticated
        USING (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'documents'
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
    $pol$;

    -- Contracts storage: employees have SELECT only on their own folder; writes restricted to Admin / employee.manage
    EXECUTE 'DROP POLICY IF EXISTS employee_contracts_storage_select ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_contracts_storage_select ON storage.objects
        FOR SELECT TO authenticated
        USING (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'contracts'
          AND (
            public.is_admin()
            OR public.has_permission('employee.manage')
            OR (
              public.is_active_user()
              AND public.has_permission('profile.view_own')
              AND (storage.foldername(name))[2] = auth.uid()::text
            )
          )
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS employee_contracts_storage_write ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_contracts_storage_write ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'contracts'
          AND lower(storage.extension(name)) IN ('pdf', 'jpg', 'jpeg', 'png')
          AND (public.is_admin() OR public.has_permission('employee.manage'))
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS employee_contracts_storage_update ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY employee_contracts_storage_update ON storage.objects
        FOR UPDATE TO authenticated
        USING (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'contracts'
          AND (public.is_admin() OR public.has_permission('employee.manage'))
        )
        WITH CHECK (
          bucket_id = 'employee-files'
          AND (storage.foldername(name))[1] = 'contracts'
          AND lower(storage.extension(name)) IN ('pdf', 'jpg', 'jpeg', 'png')
          AND (public.is_admin() OR public.has_permission('employee.manage'))
        )
    $pol$;
  END IF;
END $$;
