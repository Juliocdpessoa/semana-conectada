-- Row invariant only; actor-specific authority remains enforced by the report
-- RPC and before-update trigger. No task/history update or backfill.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $guard$
BEGIN
 IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
     WHERE conrelid='public.activities'::regclass
       AND conname='activities_status_justification_consistency' AND contype='c')
 IS DISTINCT FROM 'CHECK ((((status = ANY (ARRAY[''NÃO EXECUTADO''::text, ''CANCELADA''::text])) AND (NULLIF(btrim(justification), ''''::text) IS NOT NULL)) OR ((status <> ALL (ARRAY[''NÃO EXECUTADO''::text, ''CANCELADA''::text])) AND (NULLIF(btrim(justification), ''''::text) IS NULL))))'
 THEN RAISE EXCEPTION 'Unexpected activity consistency constraint; stopped without changing it.'; END IF;
END;
$guard$;
ALTER TABLE public.activities
 DROP CONSTRAINT activities_status_justification_consistency,
 ADD CONSTRAINT activities_status_justification_consistency CHECK (
   (status='NÃO EXECUTADO' AND (
     nullif(btrim(justification),'') IS NOT NULL OR nullif(btrim(observation),'') IS NOT NULL
   ))
   OR (status='CANCELADA' AND nullif(btrim(justification),'') IS NOT NULL)
   OR (status NOT IN ('NÃO EXECUTADO','CANCELADA') AND nullif(btrim(justification),'') IS NULL)
 ) NOT VALID;
ALTER TABLE public.activities VALIDATE CONSTRAINT activities_status_justification_consistency;
