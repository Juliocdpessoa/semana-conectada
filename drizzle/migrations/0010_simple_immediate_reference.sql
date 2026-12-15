-- Proposed incremental migration; apply with the supported migration runner
-- before publishing the new form. No historical update/delete/backfill.
CREATE OR REPLACE FUNCTION public.register_simple_immediates(p_week_id uuid,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE
 site uuid; item jsonb; found_id uuid; new_id uuid; order_key text;
 created_count integer:=0; existing_count integer:=0; result jsonb:='[]'::jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce((public.password_reset_state()->>'allowed')::boolean,false)
 THEN RAISE EXCEPTION 'Acesso não autorizado.'; END IF;
 IF NOT (public.has_role(auth.uid(),'planning') OR public.has_role(auth.uid(),'admin'))
 THEN RAISE EXCEPTION 'Somente planejamento/administrador pode cadastrar IMEDIATAS.'; END IF;
 SELECT worksite_id INTO site FROM public.weeks WHERE id=p_week_id;
 IF site IS NULL OR NOT coalesce(public.can_access_worksite(auth.uid(),site),false)
 THEN RAISE EXCEPTION 'Sem acesso à semana/obra.'; END IF;
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Informe entre 1 e 1000 imediatas.'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF length(btrim(coalesce(item->>'order_number',''))) NOT BETWEEN 1 AND 64
    OR length(btrim(coalesce(item->>'description',''))) NOT BETWEEN 3 AND 500
  THEN RAISE EXCEPTION 'Informe ordem e descrição válidas.'; END IF;
 END LOOP;
 -- Serialize registrations in this week: concurrent manual/import submissions
 -- cannot create a second reference for the same order. No activity row lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('immediate-register:'||p_week_id::text,0));
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  order_key:=upper(btrim(item->>'order_number'));
  SELECT id INTO found_id FROM public.activities
   WHERE week_id=p_week_id AND worksite_id=site AND is_immediate
     AND upper(btrim(order_number))=order_key ORDER BY created_at,id LIMIT 1;
  IF found_id IS NOT NULL THEN
   existing_count:=existing_count+1;
   result:=result||jsonb_build_array(jsonb_build_object('id',found_id,'existing',true));
   CONTINUE;
  END IF;
  INSERT INTO public.activities(worksite_id,week_id,source_key,order_number,description,scheduled_date,planning_data,is_immediate,created_by,status)
   VALUES(site,p_week_id,'IMD-ORDER-'||order_key,btrim(item->>'order_number'),btrim(item->>'description'),NULL,'{}'::jsonb,true,auth.uid(),'Sem apontamento')
   ON CONFLICT(week_id,source_key) DO NOTHING RETURNING id INTO new_id;
  IF new_id IS NULL THEN
   SELECT id INTO new_id FROM public.activities WHERE week_id=p_week_id AND worksite_id=site AND is_immediate AND source_key='IMD-ORDER-'||order_key;
   IF new_id IS NULL THEN RAISE EXCEPTION 'Não foi possível confirmar a imediata.'; END IF;
   existing_count:=existing_count+1;
   result:=result||jsonb_build_array(jsonb_build_object('id',new_id,'existing',true));
  ELSE
   created_count:=created_count+1;
   result:=result||jsonb_build_array(jsonb_build_object('id',new_id,'existing',false));
  END IF;
 END LOOP;
 RETURN jsonb_build_object('count',created_count,'existing',existing_count,'rows',result);
END;
$function$;
REVOKE ALL ON FUNCTION public.register_simple_immediates(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.register_simple_immediates(uuid,jsonb) TO authenticated;
--> statement-breakpoint
DO $migration$
DECLARE definition text; old_block text;
BEGIN
 SELECT pg_get_functiondef('public.bulk_update_activity_reports(uuid[],text,text,text,uuid[])'::regprocedure) INTO definition;
 old_block:='  IF p_status = ''NÃO EXECUTADO'' AND coalesce(v_justification, '''') LIKE ''08 -%'' THEN
    UPDATE public.activities
       SET status = ''EXECUTADO'', justification = NULL
     WHERE id = ANY(p_linked_ids)
       AND week_id = v_week_id
       AND is_immediate = true;
  END IF;';
 IF strpos(definition,old_block)=0 THEN RAISE EXCEPTION 'Unexpected immediate-link implementation; stopped without changing it.'; END IF;
 EXECUTE replace(definition,old_block,'  -- Immediate links explain a deviation only; never update the linked activity.');
END;
$migration$;
NOTIFY pgrst,'reload schema';
