SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $guard$
DECLARE
  target_week public.weeks%ROWTYPE;
BEGIN
  SELECT * INTO target_week
  FROM public.weeks
  WHERE id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target week is absent; deletion stopped.';
  END IF;
  IF target_week.worksite_id IS DISTINCT FROM '52504243-0000-4000-8000-000000000001'::uuid
     OR target_week.code IS DISTINCT FROM '052 e 053-2026 Programação'
     OR target_week.created_at::date IS DISTINCT FROM '2026-12-18'::date THEN
    RAISE EXCEPTION 'Target week identity differs from the authorized identity; deletion stopped.';
  END IF;
  IF target_week.is_active OR target_week.lifecycle_status IS DISTINCT FROM 'preparation' THEN
    RAISE EXCEPTION 'Target week is not inactive preparation; deletion stopped.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sap_confirmation_imports WHERE week_id = target_week.id)
     OR EXISTS (SELECT 1 FROM public.weekly_rs_closures WHERE week_id = target_week.id) THEN
    RAISE EXCEPTION 'Target week has SAP imports or RS closures; deletion stopped.';
  END IF;
  IF (SELECT count(*) FROM public.weekly_rs_program_bases WHERE week_id = target_week.id) <> 1
     OR (SELECT count(*) FROM public.weekly_rs_program_base_history WHERE week_id = target_week.id) <> 1 THEN
    RAISE EXCEPTION 'Target program base/history state differs from the authorized state; deletion stopped.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.weeks
    WHERE id = '39e2842f-1b4e-408e-823a-1da5e66aeef3'::uuid
      AND worksite_id = '52504243-0000-4000-8000-000000000001'::uuid
      AND code = '051-2026 Programação'
      AND is_active
      AND lifecycle_status = 'operational'
  ) THEN
    RAISE EXCEPTION 'Operational week 51 guard failed; deletion stopped.';
  END IF;
END;
$guard$;

CREATE TABLE public.internal_week_recovery_archives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_week_id uuid NOT NULL UNIQUE,
  worksite_id uuid NOT NULL,
  target_code text NOT NULL,
  captured_at timestamp with time zone NOT NULL DEFAULT now(),
  reason text NOT NULL,
  payload jsonb NOT NULL
);
REVOKE ALL PRIVILEGES ON TABLE public.internal_week_recovery_archives FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public.internal_week_recovery_archives FROM anon, authenticated, service_role;
ALTER TABLE public.internal_week_recovery_archives ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.internal_week_recovery_archives IS 'Internal recovery archives for explicitly authorized one-time week deletions. No client grants or RLS policies; target_week_id intentionally has no foreign key.';

INSERT INTO public.internal_week_recovery_archives (
  target_week_id,
  worksite_id,
  target_code,
  reason,
  payload
)
SELECT
  w.id,
  w.worksite_id,
  w.code,
  'Explicitly authorized one-time deletion of incorrectly imported inactive preparation week; complete affected-row recovery snapshot.',
  jsonb_build_object(
    'archive_format_version', 1,
    'captured_at', now(),
    'week', to_jsonb(w),
    'operational_week_guard', (
      SELECT to_jsonb(ow) FROM public.weeks ow
      WHERE ow.id = '39e2842f-1b4e-408e-823a-1da5e66aeef3'::uuid
    ),
    'immutable_function_before', pg_get_functiondef('public.rs_archive_immutable()'::regprocedure),
    'activities', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.activities a
      WHERE a.week_id = w.id
    ), '[]'::jsonb),
    'activity_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.activity_history h
      WHERE h.week_id = w.id OR h.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
    ), '[]'::jsonb),
    'activity_immediate_links', COALESCE((
      SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.activity_immediate_links l
      WHERE l.week_id = w.id
         OR l.planned_activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
         OR l.immediate_activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
    ), '[]'::jsonb),
    'activity_reprogrammings', COALESCE((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.activity_reprogrammings r
      WHERE r.week_id = w.id OR r.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
    ), '[]'::jsonb),
    'sync_jobs', COALESCE((
      SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.sync_jobs j
      WHERE j.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
    ), '[]'::jsonb),
    'overtime_requests', COALESCE((
      SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM public.overtime_requests o
      WHERE o.week_id = w.id OR o.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
    ), '[]'::jsonb),
    'overtime_pt_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(oh) ORDER BY oh.id) FROM public.overtime_pt_history oh
      WHERE oh.request_id IN (
        SELECT o.id FROM public.overtime_requests o
        WHERE o.week_id = w.id OR o.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      )
    ), '[]'::jsonb),
    'nexo_backup_capture_queue', COALESCE((
      SELECT jsonb_agg(to_jsonb(q) ORDER BY q.week_id, q.basis_version) FROM public.nexo_backup_capture_queue q
      WHERE q.week_id = w.id
    ), '[]'::jsonb),
    'nexo_backup_jobs', COALESCE((
      SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.nexo_backup_jobs j
      WHERE j.week_id = w.id
    ), '[]'::jsonb),
    'sap_confirmation_import_receipts', COALESCE((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.request_id) FROM public.sap_confirmation_import_receipts r
      WHERE r.week_id = w.id
    ), '[]'::jsonb),
    'sap_confirmation_imports', COALESCE((
      SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.sap_confirmation_imports i
      WHERE i.week_id = w.id
    ), '[]'::jsonb),
    'sap_confirmation_rows', COALESCE((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.sap_confirmation_rows r
      WHERE r.week_id = w.id
    ), '[]'::jsonb),
    'sap_week_closure_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.sap_week_closure_history h
      WHERE h.week_id = w.id
    ), '[]'::jsonb),
    'weekly_capacity_journey', COALESCE((
      SELECT jsonb_agg(to_jsonb(j) ORDER BY j.week_id) FROM public.weekly_capacity_journey j
      WHERE j.week_id = w.id
    ), '[]'::jsonb),
    'weekly_capacity_journey_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.weekly_capacity_journey_history h
      WHERE h.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_availability', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.week_id) FROM public.weekly_rs_availability a
      WHERE a.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_availability_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.week_id, h.version) FROM public.weekly_rs_availability_history h
      WHERE h.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_program_bases', COALESCE((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY b.week_id) FROM public.weekly_rs_program_bases b
      WHERE b.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_program_base_history', COALESCE((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.week_id, h.version) FROM public.weekly_rs_program_base_history h
      WHERE h.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_closures', COALESCE((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.weekly_rs_closures c
      WHERE c.week_id = w.id
    ), '[]'::jsonb),
    'weekly_rs_closure_items', COALESCE((
      SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.weekly_rs_closure_items i
      WHERE i.closure_id IN (SELECT id FROM public.weekly_rs_closures WHERE week_id = w.id)
    ), '[]'::jsonb),
    'weekly_rs_closure_scopes', COALESCE((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.closure_id, s.scope) FROM public.weekly_rs_closure_scopes s
      WHERE s.closure_id IN (SELECT id FROM public.weekly_rs_closures WHERE week_id = w.id)
    ), '[]'::jsonb),
    'manifest', jsonb_build_object(
      'total_weeks_before', (SELECT count(*) FROM public.weeks),
      'total_activities_before', (SELECT count(*) FROM public.activities),
      'non_target_activities_before', (SELECT count(*) FROM public.activities WHERE week_id <> w.id),
      'total_overtime_before', (SELECT count(*) FROM public.overtime_requests),
      'total_backup_jobs_before', (SELECT count(*) FROM public.nexo_backup_jobs),
      'activities', (SELECT count(*) FROM public.activities WHERE week_id = w.id),
      'activity_history', (
        SELECT count(*) FROM public.activity_history h
        WHERE h.week_id = w.id OR h.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      ),
      'activity_immediate_links', (
        SELECT count(*) FROM public.activity_immediate_links l
        WHERE l.week_id = w.id
           OR l.planned_activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
           OR l.immediate_activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      ),
      'activity_reprogrammings', (
        SELECT count(*) FROM public.activity_reprogrammings r
        WHERE r.week_id = w.id OR r.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      ),
      'sync_jobs', (
        SELECT count(*) FROM public.sync_jobs j
        WHERE j.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      ),
      'linked_overtime_preserved', (
        SELECT count(*) FROM public.overtime_requests o
        WHERE o.week_id = w.id OR o.activity_id IN (SELECT id FROM public.activities WHERE week_id = w.id)
      ),
      'backup_queue', (SELECT count(*) FROM public.nexo_backup_capture_queue WHERE week_id = w.id),
      'backup_jobs_preserved_with_reference_cleared', (SELECT count(*) FROM public.nexo_backup_jobs WHERE week_id = w.id),
      'sap_confirmation_import_receipts', (SELECT count(*) FROM public.sap_confirmation_import_receipts WHERE week_id = w.id),
      'sap_confirmation_imports', (SELECT count(*) FROM public.sap_confirmation_imports WHERE week_id = w.id),
      'sap_confirmation_rows', (SELECT count(*) FROM public.sap_confirmation_rows WHERE week_id = w.id),
      'sap_week_closure_history', (SELECT count(*) FROM public.sap_week_closure_history WHERE week_id = w.id),
      'weekly_capacity_journey', (SELECT count(*) FROM public.weekly_capacity_journey WHERE week_id = w.id),
      'weekly_capacity_journey_history', (SELECT count(*) FROM public.weekly_capacity_journey_history WHERE week_id = w.id),
      'weekly_rs_availability', (SELECT count(*) FROM public.weekly_rs_availability WHERE week_id = w.id),
      'weekly_rs_availability_history', (SELECT count(*) FROM public.weekly_rs_availability_history WHERE week_id = w.id),
      'weekly_rs_program_bases', (SELECT count(*) FROM public.weekly_rs_program_bases WHERE week_id = w.id),
      'weekly_rs_program_base_history', (SELECT count(*) FROM public.weekly_rs_program_base_history WHERE week_id = w.id),
      'weekly_rs_closures', (SELECT count(*) FROM public.weekly_rs_closures WHERE week_id = w.id)
    )
  )
FROM public.weeks w
WHERE w.id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;

DO $archive_guard$
DECLARE
  archived jsonb;
BEGIN
  SELECT payload INTO STRICT archived
  FROM public.internal_week_recovery_archives
  WHERE target_week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;

  IF archived->'week'->>'id' <> '703a730c-4b4e-43ad-994e-838d5f988390'
     OR jsonb_array_length(archived->'activities') <> (archived->'manifest'->>'activities')::integer
     OR jsonb_array_length(archived->'activity_history') <> (archived->'manifest'->>'activity_history')::integer
     OR jsonb_array_length(archived->'weekly_rs_program_bases') <> 1
     OR jsonb_array_length(archived->'weekly_rs_program_base_history') <> 1
     OR jsonb_array_length(archived->'nexo_backup_capture_queue') <> (archived->'manifest'->>'backup_queue')::integer
     OR jsonb_array_length(archived->'nexo_backup_jobs') <> (archived->'manifest'->>'backup_jobs_preserved_with_reference_cleared')::integer THEN
    RAISE EXCEPTION 'Recovery archive completeness check failed; deletion stopped.';
  END IF;
END;
$archive_guard$;

CREATE OR REPLACE FUNCTION public.rs_archive_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE'
     AND TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME = 'weekly_rs_program_base_history'
     AND OLD.week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Histórico preservado: não é permitido alterar ou excluir versões e cargas SAP. Reabra a semana para gerar nova versão.';
END
$function$;

DELETE FROM public.weekly_rs_program_base_history
WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;

CREATE OR REPLACE FUNCTION public.rs_archive_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN RAISE EXCEPTION 'Histórico preservado: não é permitido alterar ou excluir versões e cargas SAP. Reabra a semana para gerar nova versão.'; END $function$;

DO $restore_guard$
DECLARE
  original_definition text;
BEGIN
  SELECT payload->>'immutable_function_before' INTO STRICT original_definition
  FROM public.internal_week_recovery_archives
  WHERE target_week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;
  IF pg_get_functiondef('public.rs_archive_immutable()'::regprocedure) IS DISTINCT FROM original_definition THEN
    RAISE EXCEPTION 'Immutable-history function was not restored byte-for-byte; transaction stopped.';
  END IF;
END;
$restore_guard$;

DELETE FROM public.weekly_rs_program_bases
WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;

DELETE FROM public.activity_reprogrammings
WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid
   OR activity_id IN (
     SELECT id FROM public.activities
     WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid
   );

DELETE FROM public.weeks
WHERE id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid
  AND worksite_id = '52504243-0000-4000-8000-000000000001'::uuid
  AND code = '052 e 053-2026 Programação'
  AND NOT is_active
  AND lifecycle_status = 'preparation';

DO $final_guard$
DECLARE
  archived jsonb;
BEGIN
  SELECT payload INTO STRICT archived
  FROM public.internal_week_recovery_archives
  WHERE target_week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid;

  IF EXISTS (SELECT 1 FROM public.weeks WHERE id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
     OR EXISTS (SELECT 1 FROM public.activities WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
     OR EXISTS (SELECT 1 FROM public.weekly_rs_program_bases WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
     OR EXISTS (SELECT 1 FROM public.weekly_rs_program_base_history WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
     OR EXISTS (SELECT 1 FROM public.nexo_backup_capture_queue WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
     OR EXISTS (SELECT 1 FROM public.nexo_backup_jobs WHERE week_id = '703a730c-4b4e-43ad-994e-838d5f988390'::uuid) THEN
    RAISE EXCEPTION 'Target deletion verification failed; transaction stopped.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.weeks
    WHERE id = '39e2842f-1b4e-408e-823a-1da5e66aeef3'::uuid
      AND worksite_id = '52504243-0000-4000-8000-000000000001'::uuid
      AND code = '051-2026 Programação'
      AND is_active
      AND lifecycle_status = 'operational'
  ) THEN
    RAISE EXCEPTION 'Operational week 51 was not preserved; transaction stopped.';
  END IF;

  IF (SELECT count(*) FROM public.weeks) <> (archived->'manifest'->>'total_weeks_before')::integer - 1
     OR (SELECT count(*) FROM public.activities WHERE week_id <> '703a730c-4b4e-43ad-994e-838d5f988390'::uuid)
        <> (archived->'manifest'->>'non_target_activities_before')::integer
     OR (SELECT count(*) FROM public.overtime_requests) <> (archived->'manifest'->>'total_overtime_before')::integer
     OR (SELECT count(*) FROM public.nexo_backup_jobs) <> (archived->'manifest'->>'total_backup_jobs_before')::integer THEN
    RAISE EXCEPTION 'Non-target preservation counts failed; transaction stopped.';
  END IF;

  IF pg_get_functiondef('public.rs_archive_immutable()'::regprocedure)
     IS DISTINCT FROM archived->>'immutable_function_before' THEN
    RAISE EXCEPTION 'Final immutable-function restoration check failed; transaction stopped.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'internal_week_recovery_archives' AND c.relrowsecurity
  ) OR EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'internal_week_recovery_archives'
  ) OR EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'internal_week_recovery_archives'
      AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  ) THEN
    RAISE EXCEPTION 'Recovery archive access guard failed; transaction stopped.';
  END IF;
END;
$final_guard$;