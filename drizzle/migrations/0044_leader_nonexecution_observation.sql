-- No task/history backfill. Preserve RPC locking, RLS, PT fields and audit.
-- Patch only verified validation fragments of the CURRENT deployed functions,
-- rather than reinstalling an older trigger and losing intervening fixes.
CREATE OR REPLACE FUNCTION public.is_exclusive_activity_leader()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
 SELECT auth.uid() IS NOT NULL
   AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='leader')
   AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role<>'leader');
$$;
REVOKE ALL ON FUNCTION public.is_exclusive_activity_leader() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_exclusive_activity_leader() TO authenticated;
--> statement-breakpoint
DO $migration$
DECLARE
 definition text;
 original text;
 replacement text;
BEGIN
 SELECT pg_get_functiondef('public.bulk_update_activity_reports(uuid[],text,text,text,uuid[])'::regprocedure) INTO definition;
 IF definition LIKE '%v_leader_observation boolean;%' THEN
  RAISE EXCEPTION 'Leader observation migration already applied; verify migration journal.';
 END IF;
 original := '  v_is_operation boolean;';
 IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Unexpected report declaration; migration stopped.'; END IF;
 definition:=replace(definition,original,original||E'\n  v_leader_observation boolean;');
 original := '  IF p_status IN (''NÃO EXECUTADO'', ''CANCELADA'') AND v_justification IS NULL THEN
    RAISE EXCEPTION ''Justificativa é obrigatória.'';
  END IF;';
 replacement := '  v_leader_observation := public.is_exclusive_activity_leader() AND p_status=''NÃO EXECUTADO'';
  IF v_leader_observation THEN
    IF nullif(btrim(p_justification),'''') IS NOT NULL THEN
      RAISE EXCEPTION ''O perfil Líder não pode selecionar a justificativa padrão.'';
    END IF;
    IF nullif(btrim(p_observation),'''') IS NULL THEN
      RAISE EXCEPTION ''Informe nas observações o motivo da não execução.'';
    END IF;
  ELSIF p_status IN (''NÃO EXECUTADO'', ''CANCELADA'') AND v_justification IS NULL THEN
    RAISE EXCEPTION ''Justificativa é obrigatória.'';
  END IF;';
 IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Unexpected report validation; migration stopped.'; END IF;
 definition:=replace(definition,original,replacement);
 original:='justification = CASE WHEN v_is_operation THEN activities.justification ELSE v_justification END';
 replacement:='justification = CASE WHEN v_is_operation THEN activities.justification WHEN v_leader_observation AND activities.status=''NÃO EXECUTADO'' THEN activities.justification ELSE v_justification END';
 IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Unexpected justification assignment; migration stopped.'; END IF;
 definition:=replace(definition,original,replacement);
 original:='           ELSE coalesce(planning_data, ''{}''::jsonb) - ''__linked_immediate_ids''';
 replacement:='           WHEN v_leader_observation AND activities.status=''NÃO EXECUTADO'' THEN coalesce(planning_data, ''{}''::jsonb)
           ELSE coalesce(planning_data, ''{}''::jsonb) - ''__linked_immediate_ids''';
 IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Unexpected immediate-link assignment; migration stopped.'; END IF;
 definition:=replace(definition,original,replacement);
 EXECUTE definition;

 SELECT pg_get_functiondef('public.tg_activities_before_update()'::regprocedure) INTO definition;
 original:='IF NEW.status IN (''NÃO EXECUTADO'',''CANCELADA'') THEN NEW.justification:=nullif(btrim(NEW.justification),'''');';
 replacement:='IF public.is_exclusive_activity_leader() AND NEW.status=''NÃO EXECUTADO'' THEN
   IF nullif(btrim(NEW.observation),'''') IS NULL THEN RAISE EXCEPTION ''Informe nas observações o motivo da não execução.''; END IF;
   IF NEW.justification IS NOT NULL AND NEW.justification IS DISTINCT FROM OLD.justification THEN RAISE EXCEPTION ''O perfil Líder não pode selecionar a justificativa padrão.''; END IF;
   NEW.justification:=CASE WHEN OLD.status=''NÃO EXECUTADO'' THEN OLD.justification ELSE NULL END;
   IF OLD.status=''NÃO EXECUTADO'' THEN
     NEW.planning_data:=coalesce(NEW.planning_data,''{}''::jsonb)-''__linked_immediate_ids'' || CASE WHEN coalesce(OLD.planning_data,''{}''::jsonb) ? ''__linked_immediate_ids'' THEN jsonb_build_object(''__linked_immediate_ids'',OLD.planning_data->''__linked_immediate_ids'') ELSE ''{}''::jsonb END;
   ELSE NEW.planning_data:=coalesce(NEW.planning_data,''{}''::jsonb)-''__linked_immediate_ids''; END IF;
 ELSIF NEW.status IN (''NÃO EXECUTADO'',''CANCELADA'') THEN NEW.justification:=nullif(btrim(NEW.justification),'''');';
 IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Unexpected activity trigger validation; migration stopped.'; END IF;
 definition:=replace(definition,original,replacement);
 EXECUTE definition;
END;
$migration$;
--> statement-breakpoint
NOTIFY pgrst,'reload schema';
