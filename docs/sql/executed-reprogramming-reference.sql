-- Applied directly on 2026-12-01. Reference only: NOT an automatic migration.
-- The connector did not register this DDL in the project's migration journal.
-- Do not re-run against production; review with provider support before migration reconciliation.
-- No historical reasons are invented. New changes are audited atomically.
CREATE TABLE public.activity_reprogrammings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 activity_id uuid NOT NULL REFERENCES public.activities(id) ON DELETE CASCADE,
 worksite_id uuid NOT NULL REFERENCES public.worksites(id),
 week_id uuid NOT NULL REFERENCES public.weeks(id),
 previous_date date, new_date date,
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 actor_id uuid NOT NULL, actor_name text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 CHECK(previous_date IS DISTINCT FROM new_date)
);
CREATE INDEX activity_reprogrammings_activity_time ON public.activity_reprogrammings(activity_id,changed_at,id);
ALTER TABLE public.activity_reprogrammings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.activity_reprogrammings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.activity_reprogrammings TO authenticated;
CREATE POLICY activity_reprogrammings_read ON public.activity_reprogrammings FOR SELECT TO authenticated
 USING((SELECT public.password_access_allowed()) AND (SELECT public.is_approved(auth.uid())) AND EXISTS(
  SELECT 1 FROM public.activities a WHERE a.id=activity_id AND a.worksite_id=activity_reprogrammings.worksite_id
  AND public.can_access_worksite(auth.uid(),a.worksite_id)));

CREATE FUNCTION public.audit_executed_reprogramming() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE context jsonb; justification text; actor_label text;
BEGIN
 IF OLD.status='EXECUTADO' AND OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date THEN
  IF auth.uid() IS NULL OR NOT coalesce(public.password_access_allowed(),false)
   OR NOT coalesce(public.is_approved(auth.uid()),false)
   OR NOT (public.has_role(auth.uid(),'planning') OR public.has_role(auth.uid(),'admin'))
   OR NOT coalesce(public.can_access_worksite(auth.uid(),OLD.worksite_id),false) THEN
    RAISE EXCEPTION 'Sem permissão para reprogramar uma tarefa executada' USING ERRCODE='42501';
  END IF;
  context:=coalesce(nullif(current_setting('nexo.reprogramming_context',true),''),'{}')::jsonb;
  justification:=nullif(btrim(context->>'reason',E' \t\n\r'),'');
  IF context->>'id' IS DISTINCT FROM OLD.id::text OR justification IS NULL
   OR char_length(justification) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'Informe uma justificativa de 10 a 2000 caracteres para alterar a data de uma tarefa EXECUTADA' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(nullif(btrim(full_name),''),'Usuário') INTO actor_label FROM public.profiles WHERE id=auth.uid();
  INSERT INTO public.activity_reprogrammings(activity_id,worksite_id,week_id,previous_date,new_date,reason,actor_id,actor_name)
   VALUES(OLD.id,OLD.worksite_id,OLD.week_id,OLD.scheduled_date,NEW.scheduled_date,justification,auth.uid(),coalesce(actor_label,'Usuário'));
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_executed_reprogramming() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_audit_executed_reprogramming AFTER UPDATE OF scheduled_date ON public.activities
 FOR EACH ROW EXECUTE FUNCTION public.audit_executed_reprogramming();

-- Preserve the existing locks, field/version checks, cutoff trigger and permissions.
-- The transaction-local context exists only around this row's UPDATE.
DO $migration$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.patch_activity_planning_fields(jsonb)'::regprocedure) INTO definition;
 IF position('   UPDATE public.activities SET' IN definition)=0 OR position('   n:=n+1;' IN definition)=0 THEN
  RAISE EXCEPTION 'Unexpected planning patch definition; review before migration'; END IF;
 definition:=replace(definition,'   UPDATE public.activities SET',
  $insert$   IF r ? 'reprogramming_reason' AND jsonb_typeof(r->'reprogramming_reason') NOT IN ('string','null') THEN RAISE EXCEPTION 'Justificativa inválida' USING ERRCODE='22023'; END IF;
   PERFORM set_config('nexo.reprogramming_context',jsonb_build_object('id',a.id,'reason',r->>'reprogramming_reason')::text,true);
   UPDATE public.activities SET$insert$);
 definition:=replace(definition,'   n:=n+1;',
  $insert$   PERFORM set_config('nexo.reprogramming_context','',true);
   n:=n+1;$insert$);
 EXECUTE definition;

 SELECT pg_get_functiondef('public.get_activities_page(uuid,jsonb,integer,integer)'::regprocedure) INTO definition;
 IF position('  SELECT b.*,' IN definition)=0 OR position('pass_confined AND' IN definition)=0 THEN
  RAISE EXCEPTION 'Unexpected activity page definition; review before migration'; END IF;
 definition:=replace(definition,'  SELECT b.*,', $insert$  SELECT b.*,
    (coalesce(p_filters->>'reprogrammedAfterExecution','all') NOT IN ('yes','no') OR
     EXISTS(SELECT 1 FROM public.activity_reprogrammings ar WHERE ar.activity_id=b.id) = ((p_filters->>'reprogrammedAfterExecution')='yes')) pass_reprogramming,$insert$);
 definition:=replace(definition,'pass_confined AND','pass_reprogramming AND pass_confined AND');
 definition:=replace(definition,'to_jsonb(x) - ARRAY[', $insert$(to_jsonb(x)||jsonb_build_object('reprogramming_history',coalesce((SELECT jsonb_agg(jsonb_build_object('previous_date',ar.previous_date,'new_date',ar.new_date,'reason',ar.reason,'actor_name',ar.actor_name,'changed_at',ar.changed_at) ORDER BY ar.changed_at,ar.id) FROM public.activity_reprogrammings ar WHERE ar.activity_id=x.id),'[]'::jsonb))) - ARRAY['pass_reprogramming',$insert$);
 EXECUTE definition;

 -- Include the reason in the existing timeline/archive, without a duplicate event.
 IF to_regprocedure('public.tg_activities_after_update()') IS NOT NULL THEN
  SELECT pg_get_functiondef('public.tg_activities_after_update()'::regprocedure) INTO definition;
  IF position('INSERT INTO public.activity_history(' IN definition)=0 THEN RAISE EXCEPTION 'Unexpected activity audit definition'; END IF;
  definition:=replace(definition,'INSERT INTO public.activity_history(',
   $insert$IF OLD.status='EXECUTADO' AND OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date THEN
    new_business:=new_business||jsonb_build_object('reprogramming_reason',coalesce(nullif(current_setting('nexo.reprogramming_context',true),''),'{}')::jsonb->>'reason');
   END IF;
   INSERT INTO public.activity_history($insert$);
  EXECUTE definition;
 END IF;

 -- Future automatic backups include the immutable audit table; no capture is forced here.
 IF to_regprocedure('public.capture_nexo_backup(uuid,integer)') IS NOT NULL THEN
  SELECT pg_get_functiondef('public.capture_nexo_backup(uuid,integer)'::regprocedure) INTO definition;
  IF position($needle$'activities','activity_history'$needle$ IN definition)=0 THEN RAISE EXCEPTION 'Unexpected backup allowlist'; END IF;
  definition:=replace(definition,$needle$'activities','activity_history'$needle$,$insert$'activities','activity_history','activity_reprogrammings'$insert$);
  EXECUTE definition;
 END IF;
END $migration$;
