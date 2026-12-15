CREATE OR REPLACE FUNCTION public.bulk_update_activity_reports(p_ids uuid[], p_status text, p_justification text, p_observation text, p_linked_ids uuid[] DEFAULT ARRAY[]::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_week_id uuid;
  v_selected_count integer;
  v_linked_count integer;
  v_justification text;
  v_is_operation boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Usuário não autenticado.'; END IF;

  IF p_status NOT IN (
    'Sem apontamento',
    'EXECUTADO',
    'NÃO EXECUTADO',
    'AGUARDANDO PRÉ-EMISSÃO DE PT',
    'PT EM ASSINATURA',
    'PT PRÉ-EMITIDA',
    'PT ENVIADA P/ CAMPO',
    'CANCELADA'
  ) THEN
    RAISE EXCEPTION 'Status inválido.';
  END IF;

  IF coalesce(array_length(p_ids, 1), 0) = 0 OR array_length(p_ids, 1) > 500 THEN
    RAISE EXCEPTION 'Selecione entre 1 e 500 atividades.';
  END IF;

  v_justification := CASE
    WHEN p_status IN ('NÃO EXECUTADO', 'CANCELADA') THEN nullif(btrim(p_justification), '')
    ELSE NULL
  END;

  IF p_status IN ('NÃO EXECUTADO', 'CANCELADA') AND v_justification IS NULL THEN
    RAISE EXCEPTION 'Justificativa é obrigatória.';
  END IF;

  v_is_operation := public.has_role(auth.uid(), 'operation');

  IF p_status IN (
    'AGUARDANDO PRÉ-EMISSÃO DE PT',
    'PT EM ASSINATURA',
    'PT PRÉ-EMITIDA',
    'PT ENVIADA P/ CAMPO'
  )
  AND NOT public.has_role(auth.uid(), 'planning')
  AND NOT (
    v_is_operation
    AND p_status IN ('PT EM ASSINATURA', 'PT PRÉ-EMITIDA')
  ) THEN
    RAISE EXCEPTION 'Somente o perfil Planejamento pode atribuir este status.';
  END IF;

  IF p_status = 'CANCELADA' THEN
    IF NOT public.has_role(auth.uid(), 'planning') THEN
      RAISE EXCEPTION 'Somente o perfil Planejamento pode cancelar atividades.';
    END IF;
    IF v_justification NOT IN (
      '11 - MUDANÇA DE ESCOPO DA INTERVENÇÃO',
      '12 - SERVIÇO CANCELADO',
      '15 - PROGRAMAÇÃO INDEVIDA',
      '17 - TAREFA ELIMINADA EQUIVOCADAMENTE DO SAP',
      '22 - ATIVIDADE EXECUTADA ANTERIORMENTE',
      '29 - OUTROS TIPOS DE PENDENCIAS'
    ) THEN
      RAISE EXCEPTION 'Selecione uma justificativa de cancelamento válida.';
    END IF;
  END IF;

  SELECT count(*), min(week_id::text)::uuid
    INTO v_selected_count, v_week_id
    FROM public.activities
   WHERE id = ANY(p_ids);

  IF v_selected_count <> array_length(p_ids, 1) THEN
    RAISE EXCEPTION 'Uma ou mais atividades não foram encontradas ou não estão acessíveis.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.activities WHERE id = ANY(p_ids) AND week_id <> v_week_id) THEN
    RAISE EXCEPTION 'As atividades devem pertencer à mesma semana.';
  END IF;

  IF p_status = 'NÃO EXECUTADO' AND coalesce(v_justification, '') LIKE '08 -%' THEN
    IF coalesce(array_length(p_linked_ids, 1), 0) = 0 THEN
      RAISE EXCEPTION 'Selecione ao menos uma atividade imediata atendida.';
    END IF;
    SELECT count(*) INTO v_linked_count
      FROM public.activities
     WHERE id = ANY(p_linked_ids)
       AND week_id = v_week_id
       AND is_immediate = true;
    IF v_linked_count <> array_length(p_linked_ids, 1) THEN
      RAISE EXCEPTION 'Uma ou mais atividades imediatas são inválidas.';
    END IF;
  END IF;

  UPDATE public.activities
     SET status = p_status,
         justification = CASE WHEN v_is_operation THEN activities.justification ELSE v_justification END,
         observation = CASE WHEN v_is_operation THEN activities.observation ELSE p_observation END,
         planning_data = CASE
           WHEN p_status = 'NÃO EXECUTADO' AND coalesce(v_justification, '') LIKE '08 -%'
             THEN jsonb_set(coalesce(planning_data, '{}'::jsonb), '{__linked_immediate_ids}', to_jsonb(p_linked_ids), true)
           ELSE coalesce(planning_data, '{}'::jsonb) - '__linked_immediate_ids'
         END
   WHERE id = ANY(p_ids);

  IF p_status = 'NÃO EXECUTADO' AND coalesce(v_justification, '') LIKE '08 -%' THEN
    UPDATE public.activities
       SET status = 'EXECUTADO', justification = NULL
     WHERE id = ANY(p_linked_ids)
       AND week_id = v_week_id
       AND is_immediate = true;
  END IF;

  RETURN v_selected_count;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.tg_activities_before_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ DECLARE is_leader_only boolean; planning_user boolean; operation_user boolean; report_changed boolean; responsibility_changed boolean; old_business jsonb; new_business jsonb; BEGIN planning_user := auth.uid() IS NOT NULL AND (public.has_role(auth.uid(),'planning') OR public.has_role(auth.uid(),'admin')); operation_user := auth.uid() IS NOT NULL AND public.has_role(auth.uid(),'operation'); is_leader_only := auth.uid() IS NOT NULL AND NOT (public.has_role(auth.uid(),'planning') OR public.has_role(auth.uid(),'admin')); IF NEW.status IN ('AGUARDANDO PRÉ-EMISSÃO DE PT','PT EM ASSINATURA','PT PRÉ-EMITIDA','PT ENVIADA P/ CAMPO') AND NOT planning_user AND NOT (operation_user AND NEW.status IN ('PT EM ASSINATURA','PT PRÉ-EMITIDA')) AND OLD.status IS DISTINCT FROM NEW.status THEN RAISE EXCEPTION 'Somente o perfil Planejamento pode atribuir este status.'; END IF; IF NEW.status='CANCELADA' THEN IF NOT planning_user AND (OLD.status IS DISTINCT FROM 'CANCELADA' OR OLD.justification IS DISTINCT FROM NEW.justification) THEN RAISE EXCEPTION 'Somente o perfil Planejamento pode cancelar atividades.'; END IF; IF NEW.justification NOT IN ('11 - MUDANÇA DE ESCOPO DA INTERVENÇÃO','12 - SERVIÇO CANCELADO','15 - PROGRAMAÇÃO INDEVIDA','17 - TAREFA ELIMINADA EQUIVOCADAMENTE DO SAP','22 - ATIVIDADE EXECUTADA ANTERIORMENTE','29 - OUTROS TIPOS DE PENDENCIAS') THEN RAISE EXCEPTION 'Selecione uma justificativa de cancelamento válida.'; END IF; END IF; IF NEW.status IN ('NÃO EXECUTADO','CANCELADA') THEN NEW.justification:=nullif(btrim(NEW.justification),''); IF NEW.justification IS NULL THEN RAISE EXCEPTION 'Justificativa é obrigatória para este status.'; END IF; ELSIF operation_user AND NEW.status IN ('PT EM ASSINATURA','PT PRÉ-EMITIDA') THEN NEW.justification:=OLD.justification; NEW.observation:=OLD.observation; ELSE NEW.justification:=NULL; END IF; report_changed := OLD.status IS DISTINCT FROM NEW.status OR OLD.justification IS DISTINCT FROM NEW.justification OR OLD.observation IS DISTINCT FROM NEW.observation; IF auth.uid() IS NOT NULL AND NOT planning_user THEN NEW.pbs:=OLD.pbs; IF NOT operation_user THEN NEW.pt_number:=OLD.pt_number; END IF; NEW.release_type:=OLD.release_type; NEW.d1_date:=OLD.d1_date; END IF; IF is_leader_only THEN NEW.week_id:=OLD.week_id; NEW.source_row_number:=OLD.source_row_number; NEW.source_key:=OLD.source_key; NEW.order_number:=OLD.order_number; NEW.note_number:=OLD.note_number; NEW.description:=OLD.description; NEW.area:=OLD.area; NEW.specialty:=OLD.specialty; NEW.scheduled_date:=OLD.scheduled_date; IF (coalesce(NEW.planning_data,'{}'::jsonb)-'__linked_immediate_ids') IS DISTINCT FROM (coalesce(OLD.planning_data,'{}'::jsonb)-'__linked_immediate_ids') THEN IF operation_user THEN NEW.planning_data:=coalesce(OLD.planning_data,'{}'::jsonb)||jsonb_build_object('LIBRA',NEW.planning_data->'LIBRA'); ELSE NEW.planning_data:=OLD.planning_data; END IF; END IF; NEW.is_immediate:=OLD.is_immediate; NEW.created_by:=OLD.created_by; NEW.created_at:=OLD.created_at; NEW.sync_status:=OLD.sync_status; NEW.sync_error:=OLD.sync_error; END IF; old_business:=to_jsonb(OLD)-ARRAY['id','week_id','source_row_number','source_key','planning_data','reported_by_user_id','reported_by_name','reported_by_email','reported_at','created_by','sync_status','sync_error','version','created_at','updated_at']||jsonb_build_object('libra',nullif(btrim(OLD.planning_data->>'LIBRA'),'')); new_business:=to_jsonb(NEW)-ARRAY['id','week_id','source_row_number','source_key','planning_data','reported_by_user_id','reported_by_name','reported_by_email','reported_at','created_by','sync_status','sync_error','version','created_at','updated_at']||jsonb_build_object('libra',nullif(btrim(NEW.planning_data->>'LIBRA'),'')); responsibility_changed:=report_changed OR (planning_user AND old_business IS DISTINCT FROM new_business) OR (operation_user AND old_business->'libra' IS DISTINCT FROM new_business->'libra'); IF auth.uid() IS NOT NULL AND responsibility_changed THEN NEW.reported_by_user_id:=auth.uid(); SELECT p.full_name,p.email INTO NEW.reported_by_name,NEW.reported_by_email FROM public.profiles p WHERE p.id=auth.uid(); NEW.reported_at:=now(); ELSIF auth.uid() IS NOT NULL THEN NEW.reported_by_user_id:=OLD.reported_by_user_id; NEW.reported_by_name:=OLD.reported_by_name; NEW.reported_by_email:=OLD.reported_by_email; NEW.reported_at:=OLD.reported_at; END IF; NEW.updated_at:=now(); NEW.version:=OLD.version+1; RETURN NEW; END; $function$;
