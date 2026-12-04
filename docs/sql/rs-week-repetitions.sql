-- Read-only comparison. Apply once before publishing the corresponding UI.
-- Private source reader: callers must go through the scoped public RPC below.
CREATE OR REPLACE FUNCTION public.rs_repetition_program(p_week uuid,p_closure uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE basis jsonb; av jsonb; official boolean;
BEGIN
 IF p_closure IS NULL THEN
  SELECT rows INTO basis FROM public.weekly_rs_program_bases WHERE week_id=p_week;
  SELECT rows INTO av FROM public.weekly_rs_availability WHERE week_id=p_week;
 ELSE
  SELECT payload->'rows' INTO basis FROM public.weekly_rs_closure_items WHERE closure_id=p_closure AND kind='program_basis' LIMIT 1;
  SELECT data->'availability'->'rows' INTO av FROM public.weekly_rs_closure_scopes WHERE closure_id=p_closure AND scope='ALL';
  IF basis IS NULL AND EXISTS(SELECT 1 FROM public.weekly_rs_closure_scopes WHERE closure_id=p_closure AND scope='ALL' AND data->'programBasis'->>'kind'='official') THEN
   RAISE EXCEPTION 'Arquivo sem base oficial preservada; comparação indisponível';
  END IF;
 END IF;
 official:=basis IS NOT NULL;
 IF official THEN
  RETURN QUERY WITH mapping AS (
   SELECT public.rs_program_center(r->>'center') center,min(r->>'specialty') specialty,
    CASE WHEN count(DISTINCT upper(btrim(r->>'local')))=1 THEN min(upper(btrim(r->>'local'))) END local
   FROM jsonb_array_elements(coalesce(av,'[]')) r GROUP BY 1
  ), operational AS (
   SELECT to_jsonb(a) payload FROM public.activities a WHERE p_closure IS NULL AND week_id=p_week AND NOT is_immediate
   UNION ALL SELECT payload FROM public.weekly_rs_closure_items WHERE closure_id=p_closure AND kind='activity' AND NOT coalesce((payload->>'is_immediate')::boolean,false)
  ), locations AS (
   SELECT public.normalize_sap_identifier(coalesce(payload->'planning_data'->>'Confirmação',payload->'planning_data'->>'Confirmacao')) confirmation,
    min(nullif(payload->>'description','')) description,
    CASE WHEN count(DISTINCT upper(btrim(payload->'planning_data'->>'Local'))) FILTER(WHERE upper(btrim(payload->'planning_data'->>'Local')) IN ('IARI','ROTINA'))=1
    THEN min(upper(btrim(payload->'planning_data'->>'Local'))) FILTER(WHERE upper(btrim(payload->'planning_data'->>'Local')) IN ('IARI','ROTINA')) END local
   FROM operational GROUP BY 1
  ) SELECT jsonb_build_object('confirmation',public.normalize_sap_identifier(r->>'confirmation'),
   'order_number',r->>'order_number','operation',r->>'operation',
   'description',coalesce(nullif(r->'source_data'->>'TxtDesc.Oper.',''),nullif(r->'source_data'->>'Descrição',''),o.description,''),
   'center',public.rs_program_center(r->>'center'),'local',public.rs_center_local(r->>'center',coalesce(m.local,o.local,'SEM LOCAL')),
   'included_in_rs',public.weekly_rs_included(r->>'center',m.specialty),'planned_hh',(r->>'work')::numeric,'official',true)
  FROM jsonb_array_elements(basis) r LEFT JOIN mapping m ON m.center=public.rs_program_center(r->>'center')
  LEFT JOIN locations o ON o.confirmation=public.normalize_sap_identifier(r->>'confirmation');
 ELSE
  IF p_closure IS NOT NULL AND EXISTS(SELECT 1 FROM public.weekly_rs_closure_items WHERE closure_id=p_closure AND kind='activity' AND evidence IS NULL AND NOT coalesce((payload->>'is_immediate')::boolean,false)) THEN
   RAISE EXCEPTION 'Arquivo sem evidência suficiente para comparar confirmações';
  END IF;
  RETURN QUERY SELECT to_jsonb(e)||jsonb_build_object('official',false,'confirmation',public.normalize_sap_identifier(e.confirmation)) FROM public.weekly_rs_activity_evidence(p_week) e WHERE p_closure IS NULL
   UNION ALL SELECT evidence||jsonb_build_object('official',false,'confirmation',public.normalize_sap_identifier(evidence->>'confirmation')) FROM public.weekly_rs_closure_items WHERE closure_id=p_closure AND kind='activity' AND evidence IS NOT NULL;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.rs_repetition_program(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.get_weekly_rs_repetitions(p_week_id uuid,p_local text DEFAULT NULL,p_version integer DEFAULT NULL,p_exclude boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE w public.weeks%ROWTYPE; c public.weekly_rs_closures%ROWTYPE; d jsonb; cid uuid; selected_local text:=nullif(upper(btrim(p_local)),'');
 history jsonb; adjustments jsonb; detail jsonb; adjusted jsonb; calc jsonb;
BEGIN
 SELECT * INTO w FROM public.weeks WHERE id=p_week_id;
 IF NOT FOUND OR NOT coalesce(public.can_access_sap(auth.uid()),false) OR NOT coalesce(public.can_access_worksite(auth.uid(),w.worksite_id),false) THEN RAISE EXCEPTION 'Sem acesso ao RS desta obra'; END IF;
 IF selected_local IS NOT NULL AND selected_local NOT IN ('IARI','ROTINA') THEN RAISE EXCEPTION 'Local inválido'; END IF;
 IF p_version IS NOT NULL OR w.sap_closure_status='closed' THEN
  SELECT * INTO c FROM public.weekly_rs_closures WHERE week_id=w.id AND worksite_id=w.worksite_id AND (p_version IS NULL OR version=p_version) ORDER BY version DESC LIMIT 1;
  cid:=c.id;
  IF cid IS NULL THEN RAISE EXCEPTION 'Semana fechada sem memória preservada para comparação'; END IF;
 END IF;
 d:=public.get_weekly_rs_report(w.id,selected_local,p_version);
 -- One authoritative source per week; archived weeks use their latest preserved closure.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'code',x.code,'start_date',x.start_date,'end_date',x.end_date,'closure_id',x.cid) ORDER BY x.start_date,x.end_date,x.id),'[]') INTO history
 FROM (SELECT h.*,CASE WHEN h.id=w.id THEN cid WHEN h.sap_closure_status='closed' THEN
  (SELECT id FROM public.weekly_rs_closures hc WHERE hc.week_id=h.id AND hc.worksite_id=w.worksite_id ORDER BY version DESC LIMIT 1) END cid
  FROM public.weeks h WHERE h.worksite_id=w.worksite_id AND (h.start_date,h.end_date,h.id)<=(w.start_date,w.end_date,w.id)) x;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(history) h JOIN public.weeks hw ON hw.id=(h->>'id')::uuid WHERE hw.sap_closure_status='closed' AND h->>'closure_id' IS NULL) THEN
  RAISE EXCEPTION 'Há semana anterior fechada sem arquivo preservado; comparação indisponível';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(history) h JOIN public.weekly_rs_closure_items i ON i.closure_id=(h->>'closure_id')::uuid AND i.kind='activity'
  WHERE i.evidence IS NULL AND NOT coalesce((i.payload->>'is_immediate')::boolean,false)
   AND NOT EXISTS(SELECT 1 FROM public.weekly_rs_closure_items b WHERE b.closure_id=i.closure_id AND b.kind='program_basis')) THEN
  RAISE EXCEPTION 'Arquivo anterior sem evidência suficiente para comparar confirmações';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(history) h JOIN public.weekly_rs_closure_scopes s ON s.closure_id=(h->>'closure_id')::uuid AND s.scope='ALL'
  WHERE s.data->'programBasis'->>'kind'='official' AND NOT EXISTS(SELECT 1 FROM public.weekly_rs_closure_items i WHERE i.closure_id=s.closure_id AND i.kind='program_basis')) THEN
  RAISE EXCEPTION 'Arquivo anterior sem base oficial preservada; comparação indisponível';
 END IF;
 WITH current_program AS MATERIALIZED (SELECT r,r->>'confirmation' confirmation FROM public.rs_repetition_program(w.id,cid) r),
 keys AS (SELECT DISTINCT confirmation FROM current_program WHERE confirmation<>''),
 history_sources AS MATERIALIZED (
  SELECT h,(h->>'id')::uuid week_id,(h->>'closure_id')::uuid closure_id FROM jsonb_array_elements(history) h WHERE h->>'id'<>w.id::text
 ), official_history AS MATERIALIZED (
  SELECT h.week_id,b.rows FROM history_sources h JOIN public.weekly_rs_program_bases b ON b.week_id=h.week_id AND h.closure_id IS NULL
  UNION ALL SELECT h.week_id,i.payload->'rows' FROM history_sources h JOIN public.weekly_rs_closure_items i ON i.closure_id=h.closure_id AND i.kind='program_basis'
 ), prior_program AS MATERIALIZED (
  -- Historical comparison needs only confirmation and HH, never historic SAP matching.
  SELECT w.id week_id,confirmation,(r->>'planned_hh')::numeric planned FROM current_program
  UNION ALL SELECT h.week_id,public.normalize_sap_identifier(r->>'confirmation'),(r->>'work')::numeric FROM official_history h CROSS JOIN LATERAL jsonb_array_elements(h.rows) r
  UNION ALL SELECT h.week_id,public.normalize_sap_identifier(coalesce(a.planning_data->>'Confirmação',a.planning_data->>'Confirmacao')),
   CASE WHEN v.normalized ~ '^[0-9]+(\.[0-9]+)?$' THEN v.normalized::numeric END
   FROM history_sources h JOIN public.activities a ON a.week_id=h.week_id AND h.closure_id IS NULL AND NOT a.is_immediate
   CROSS JOIN LATERAL (SELECT regexp_replace(btrim(coalesce(a.planning_data->>'Trab',a.planning_data->>'TRAB',a.planning_data->>'trab','')),'\s*h(oras?)?$','','i') cleaned) raw
   CROSS JOIN LATERAL (SELECT CASE WHEN position(',' IN raw.cleaned)>0 THEN replace(replace(raw.cleaned,'.',''),',','.') ELSE raw.cleaned END normalized) v
   WHERE NOT EXISTS(SELECT 1 FROM official_history b WHERE b.week_id=h.week_id)
  UNION ALL SELECT h.week_id,public.normalize_sap_identifier(i.evidence->>'confirmation'),(i.evidence->>'planned_hh')::numeric
   FROM history_sources h JOIN public.weekly_rs_closure_items i ON i.closure_id=h.closure_id AND i.kind='activity' AND i.evidence IS NOT NULL
   WHERE NOT EXISTS(SELECT 1 FROM official_history b WHERE b.week_id=h.week_id)
 ),
 program_occurrences AS MATERIALIZED (
  SELECT h->>'id' week_id,h->>'code' week_code,h->>'start_date' start_date,h->>'end_date' end_date,
   p.confirmation,sum(p.planned) planned
  FROM jsonb_array_elements(history) h JOIN prior_program p ON p.week_id=(h->>'id')::uuid
  WHERE p.confirmation IN (SELECT confirmation FROM keys)
  GROUP BY 1,2,3,4,5
 ), history_sap_sources AS MATERIALIZED (
  SELECT h,(h->>'id')::uuid week_id,(h->>'closure_id')::uuid closure_id,
   CASE WHEN h->>'closure_id' IS NULL THEN (SELECT i.id FROM public.sap_confirmation_imports i
    WHERE i.week_id=(h->>'id')::uuid AND i.worksite_id=w.worksite_id
     AND EXISTS(SELECT 1 FROM public.sap_confirmation_rows s WHERE s.import_id=i.id AND s.worksite_id=w.worksite_id)
    ORDER BY i.imported_at DESC,i.id DESC LIMIT 1) END source_id
  FROM jsonb_array_elements(history) h
 ), history_sap AS MATERIALIZED (
  SELECT h.week_id,public.normalize_sap_identifier(s.confirmation) confirmation,s.actual_work actual
  FROM history_sap_sources h JOIN public.sap_confirmation_rows s ON h.closure_id IS NULL AND s.import_id=h.source_id AND s.week_id=h.week_id AND s.worksite_id=w.worksite_id
  WHERE s.has_confirmation AND s.actual_work>0
  UNION ALL SELECT h.week_id,public.normalize_sap_identifier(i.payload->>'confirmation'),(i.payload->>'actual_work')::numeric
  FROM history_sap_sources h JOIN public.weekly_rs_closure_items i ON i.closure_id=h.closure_id AND i.kind='sap'
  WHERE coalesce((i.payload->>'has_confirmation')::boolean,false) AND (i.payload->>'actual_work')::numeric>0
 ), history_actuals AS MATERIALIZED (
  SELECT week_id,confirmation,sum(actual) actual FROM history_sap WHERE confirmation IN (SELECT confirmation FROM keys) GROUP BY 1,2
 ), occurrences AS MATERIALIZED (
  SELECT p.*,coalesce(a.actual,0) actual,
   (h.source_id IS NOT NULL OR (h.closure_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.weekly_rs_closure_items i WHERE i.closure_id=h.closure_id AND i.kind='sap_import'))) has_sap_source
  FROM program_occurrences p JOIN history_sap_sources h ON h.week_id=p.week_id::uuid
  LEFT JOIN history_actuals a ON a.week_id=h.week_id AND a.confirmation=p.confirmation
 ), repeated AS MATERIALIZED (
  SELECT confirmation,(array_agg(week_id ORDER BY start_date,end_date,week_id))[1] first_week_id,
   (array_agg(week_code ORDER BY start_date,end_date,week_id))[1] first_week_code,
   (array_agg(week_id ORDER BY start_date,end_date,week_id) FILTER(WHERE actual>0))[1] first_sap_week_id,
   (array_agg(week_code ORDER BY start_date,end_date,week_id) FILTER(WHERE actual>0))[1] first_sap_week_code,
   count(*) FILTER(WHERE actual>0) sap_week_count,
   coalesce(max(actual) FILTER(WHERE week_id=w.id::text),0) current_actual,
   jsonb_agg(jsonb_build_object('week_id',week_id,'week_code',week_code,'planned',planned,'actual',actual,'has_sap_source',has_sap_source) ORDER BY start_date,end_date,week_id) occurrences
  FROM occurrences GROUP BY confirmation HAVING count(*)>1
 ), removed AS MATERIALIZED (SELECT p.r FROM current_program p JOIN repeated x ON x.confirmation=p.confirmation
  WHERE x.sap_week_count>1 AND x.current_actual>0 AND x.first_sap_week_id<>w.id::text),
 available AS MATERIALIZED (SELECT public.rs_program_center(r->>'center') center,min(r->>'specialty') specialty,
  CASE WHEN count(DISTINCT upper(btrim(r->>'local')))=1 THEN min(upper(btrim(r->>'local'))) END local
  FROM jsonb_array_elements(coalesce(d->'availability'->'rows','[]')) r GROUP BY 1),
 raw_sap AS MATERIALIZED (
  SELECT to_jsonb(s) r FROM public.sap_confirmation_rows s WHERE cid IS NULL AND import_id=(d->'source'->>'id')::uuid AND s.week_id=w.id AND s.worksite_id=w.worksite_id
  UNION ALL SELECT payload FROM public.weekly_rs_closure_items WHERE closure_id=cid AND kind='sap'
 ), sap AS MATERIALIZED (SELECT r,row_number() OVER() sid,public.normalize_sap_identifier(r->>'confirmation') confirmation,public.rs_program_center(r->>'work_center') center FROM raw_sap
  WHERE coalesce((r->>'has_confirmation')::boolean,false) AND (r->>'actual_work')::numeric>0),
 matches AS MATERIALIZED (
  SELECT s.sid,count(p.confirmation) matches,CASE WHEN count(DISTINCT p.r->>'local')=1 THEN min(p.r->>'local') END local
  FROM sap s LEFT JOIN current_program p ON p.confirmation=s.confirmation AND p.confirmation<>''
   AND (coalesce((p.r->>'official')::boolean,false) OR (p.r->>'scheduled_date')::date BETWEEN
     coalesce((s.r->>'actual_start_date')::date,(s.r->>'actual_end_date')::date,(p.r->>'scheduled_date')::date) AND
     coalesce((s.r->>'actual_end_date')::date,(s.r->>'actual_start_date')::date,(p.r->>'scheduled_date')::date)) GROUP BY s.sid
 ), classified AS MATERIALIZED (
  SELECT s.r,s.confirmation,s.center,
   public.rs_center_local(s.r->>'work_center',coalesce(matches.local,m.local,'SEM LOCAL')) local,
   public.weekly_rs_included(s.r->>'work_center',m.specialty) included,
   coalesce(matches.matches,0)>0 programmed
  FROM sap s JOIN matches ON matches.sid=s.sid LEFT JOIN available m ON m.center=s.center
 ), actuals AS (SELECT confirmation,included,sum((r->>'actual_work')::numeric) actual FROM classified WHERE programmed GROUP BY 1,2),
 plans AS (SELECT confirmation,(r->>'included_in_rs')::boolean included,sum((r->>'planned_hh')::numeric) planned FROM current_program GROUP BY 1,2),
 sap_removal AS (
  SELECT s.center,s.local,sum(CASE WHEN s.programmed THEN (s.r->>'actual_work')::numeric ELSE 0 END) completed,
   sum(CASE WHEN s.programmed THEN (s.r->>'actual_work')::numeric*least(1::numeric,coalesce(p.planned,0)/nullif(a.actual,0)) ELSE 0 END) credited,
   sum(CASE WHEN NOT s.programmed AND (public.normalize_sap_identifier(s.r->>'planning_code')='2' OR
     (w.worksite_id='52504243-0000-4000-8000-000000000001'::uuid AND s.local='IARI' AND public.normalize_sap_identifier(s.r->>'planning_code')='1' AND (cid IS NULL OR coalesce((c.rules->>'externalCode1Iari')::boolean,false)))) THEN (s.r->>'actual_work')::numeric ELSE 0 END) immediate
  FROM classified s LEFT JOIN actuals a ON a.confirmation=s.confirmation AND a.included=s.included LEFT JOIN plans p ON p.confirmation=s.confirmation AND p.included=s.included
  WHERE s.confirmation IN (SELECT r->>'confirmation' FROM removed) AND (selected_local IS NULL OR s.local=selected_local) GROUP BY 1,2
 ), plan_removal AS (SELECT public.rs_program_center(r->>'center') center,r->>'local' local,sum((r->>'planned_hh')::numeric) planned FROM removed WHERE selected_local IS NULL OR r->>'local'=selected_local GROUP BY 1,2),
 deltas AS (SELECT coalesce(p.center,s.center) center,coalesce(p.local,s.local) local,coalesce(p.planned,0) programmed,coalesce(s.completed,0) completed,coalesce(s.credited,0) "completedForRs",coalesce(s.immediate,0) immediate FROM plan_removal p FULL JOIN sap_removal s USING(center,local)),
 details AS (
  SELECT x.confirmation,x.first_week_code,x.first_week_id,x.first_sap_week_id,x.first_sap_week_code,x.sap_week_count,
   (x.sap_week_count>1 AND x.current_actual>0 AND x.first_sap_week_id<>w.id::text) eligible_for_exclusion,
   x.occurrences,min(r->>'order_number') order_number,min(r->>'operation') operation,
   string_agg(DISTINCT nullif(r->>'description',''),' · ') description,string_agg(DISTINCT r->>'center',', ') centers,
   coalesce(sum((r->>'planned_hh')::numeric),0) planned_hh
  FROM repeated x JOIN current_program p ON p.confirmation=x.confirmation
  WHERE selected_local IS NULL OR p.r->>'local'=selected_local GROUP BY 1,2,3,4,5,6,7,8
 ) SELECT coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM deltas x),'[]'),coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY confirmation) FROM details x),'[]') INTO adjustments,detail;
 IF p_exclude THEN
  SELECT coalesce(jsonb_agg(r||jsonb_build_object('programmed',(r->>'programmed')::numeric-coalesce(x.programmed,0),
   'completed',(r->>'completed')::numeric-coalesce(x.completed,0),'completedForRs',coalesce((r->>'completedForRs')::numeric,(r->>'completed')::numeric)-coalesce(x."completedForRs",0),
   'immediate',(r->>'immediate')::numeric-coalesce(x.immediate,0))),'[]') INTO adjusted
  FROM jsonb_array_elements(coalesce(d->'centers','[]')) r LEFT JOIN jsonb_to_recordset(adjustments) x(center text,local text,programmed numeric,completed numeric,"completedForRs" numeric,immediate numeric)
   ON x.center=public.rs_program_center(r->>'center') AND x.local=r->>'local';
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(adjusted) r WHERE least((r->>'programmed')::numeric,(r->>'completed')::numeric,(r->>'completedForRs')::numeric,(r->>'immediate')::numeric)<-0.000001) THEN RAISE EXCEPTION 'Fontes não conciliadas com o relatório; comparação bloqueada'; END IF;
  d:=d||jsonb_build_object('centers',adjusted,'programmed',(SELECT coalesce(sum((r->>'programmed')::numeric),0) FROM jsonb_array_elements(adjusted) r),
   'completed',CASE WHEN d->'source'<>'null'::jsonb THEN (SELECT coalesce(sum((r->>'completed')::numeric),0) FROM jsonb_array_elements(adjusted) r) END,
   'immediate',CASE WHEN d->'source'<>'null'::jsonb THEN (SELECT coalesce(sum((r->>'immediate')::numeric),0) FROM jsonb_array_elements(adjusted) r) END);
  calc:=public.rs_archive_calculation(d,selected_local);
  IF coalesce((d->>'isFrozen')::boolean,false) THEN d:=d||jsonb_build_object('frozenCalculation',calc); END IF;
 END IF;
 RETURN d||jsonb_build_object('repetitions',jsonb_build_object('excluded',p_exclude,'rows',detail,'adjustments',adjustments,'rule','first-sap-confirmed-week-v2'));
END $$;
REVOKE ALL ON FUNCTION public.get_weekly_rs_repetitions(uuid,text,integer,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_weekly_rs_repetitions(uuid,text,integer,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_rs_repetition_operational_details(p_week_id uuid,p_confirmation text,p_version integer DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE w public.weeks%ROWTYPE; cid uuid; result jsonb; key text:=public.normalize_sap_identifier(p_confirmation);
BEGIN
 SELECT * INTO w FROM public.weeks WHERE id=p_week_id;
 IF NOT FOUND OR NOT coalesce(public.can_access_sap(auth.uid()),false) OR NOT coalesce(public.can_access_worksite(auth.uid(),w.worksite_id),false) THEN RAISE EXCEPTION 'Sem acesso aos registros desta obra'; END IF;
 IF key IS NULL OR key !~ '^[0-9]{1,32}$' OR p_offset IS NULL OR p_offset<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Confirmação ou paginação inválida'; END IF;
 IF p_version IS NOT NULL OR w.sap_closure_status='closed' THEN
  SELECT id INTO cid FROM public.weekly_rs_closures WHERE week_id=w.id AND worksite_id=w.worksite_id AND (p_version IS NULL OR version=p_version) ORDER BY version DESC LIMIT 1;
  IF cid IS NULL THEN RAISE EXCEPTION 'Fechamento não encontrado para os detalhes'; END IF;
 END IF;
 WITH raw AS MATERIALIZED (
  SELECT to_jsonb(a) payload FROM public.activities a WHERE cid IS NULL AND a.week_id=w.id AND a.worksite_id=w.worksite_id AND NOT a.is_immediate
  UNION ALL SELECT payload FROM public.weekly_rs_closure_items WHERE closure_id=cid AND kind='activity' AND NOT coalesce((payload->>'is_immediate')::boolean,false)
 ), filtered AS MATERIALIZED (
  SELECT payload->>'id' id,payload->>'scheduled_date' scheduled_date,payload->>'status' status,payload->>'observation' observation,
   payload->>'description' description,payload->>'order_number' order_number,payload->'planning_data'->>'Op' operation
  FROM raw WHERE public.normalize_sap_identifier(coalesce(payload->'planning_data'->>'Confirmação',payload->'planning_data'->>'Confirmacao'))=key
 ), page AS (SELECT * FROM filtered ORDER BY scheduled_date NULLS LAST,id LIMIT p_limit OFFSET p_offset)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY scheduled_date NULLS LAST,id) FROM page p),'[]'),'archived',cid IS NOT NULL) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.get_rs_repetition_operational_details(uuid,text,integer,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_rs_repetition_operational_details(uuid,text,integer,integer,integer) TO authenticated;

-- Clone the validated monthly consolidator, changing only its per-week input.
DO $$ DECLARE definition text; BEGIN
 definition:=pg_get_functiondef('public.get_monthly_rs_weeks(uuid,uuid[],text)'::regprocedure);
 IF position('public.get_weekly_rs_report(w.id,selected_local,NULL)' IN definition)=0 THEN RAISE EXCEPTION 'Revisar consolidado antes de habilitar comparação'; END IF;
 definition:=replace(definition,'FUNCTION public.get_monthly_rs_weeks(', 'FUNCTION public.get_monthly_rs_repetition_weeks(');
 definition:=replace(definition,'public.get_weekly_rs_report(w.id,selected_local,NULL)','public.get_weekly_rs_repetitions(w.id,selected_local,NULL,true)');
 EXECUTE definition;
END $$;
REVOKE ALL ON FUNCTION public.get_monthly_rs_repetition_weeks(uuid,uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_monthly_rs_repetition_weeks(uuid,uuid[],text) TO authenticated;
NOTIFY pgrst,'reload schema';
