import {PGlite} from '../.audit-tmp/reprogramming-runtime/node_modules/@electric-sql/pglite/dist/index.js';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const pg=new PGlite();
const site='52504243-0000-4000-8000-000000000001',other='20000000-0000-4000-8000-000000000002';
const w1='30000000-0000-4000-8000-000000000001',w2='30000000-0000-4000-8000-000000000002',w3='30000000-0000-4000-8000-000000000003',wx='30000000-0000-4000-8000-000000000004';
const sid='40000000-0000-4000-8000-000000000001',cid='50000000-0000-4000-8000-000000000001';
await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '10000000-0000-4000-8000-000000000001'::uuid$$;
 CREATE FUNCTION can_access_sap(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.approved',true),'yes')='yes'$$;
 CREATE FUNCTION can_access_worksite(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $2='${site}'::uuid$$;
 CREATE FUNCTION normalize_sap_identifier(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT regexp_replace(regexp_replace(btrim(coalesce($1,'')),'([,.]0+)$','','g'),'^0+(?=[0-9])','','g')$$;
 CREATE FUNCTION rs_program_center(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT upper(btrim($1))$$;
 CREATE FUNCTION rs_center_local(text,text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT CASE WHEN upper($1)='SERVIARI' THEN 'IARI' ELSE $2 END$$;
 CREATE FUNCTION weekly_rs_included(text,text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$SELECT coalesce($2,'')<>'ALPINISMO' AND coalesce($1,'') NOT IN ('HIDROJAT','HIDROJATO','INSPPINT','TECNIEND','TECNINSC')$$;
 CREATE TABLE weeks(id uuid PRIMARY KEY,worksite_id uuid,code text,label text,start_date date,end_date date,sap_closure_status text);
 CREATE TABLE weekly_rs_closures(id uuid PRIMARY KEY,week_id uuid,worksite_id uuid,version int,rules jsonb);
 CREATE TABLE weekly_rs_closure_scopes(closure_id uuid,scope text,data jsonb);
 CREATE TABLE weekly_rs_closure_items(closure_id uuid,kind text,payload jsonb,evidence jsonb);
 CREATE TABLE weekly_rs_program_bases(week_id uuid,rows jsonb);
 CREATE TABLE weekly_rs_availability(week_id uuid,rows jsonb);
 CREATE TABLE activities(id uuid,week_id uuid,is_immediate boolean,planning_data jsonb,worksite_id uuid,scheduled_date date,status text,observation text,description text,order_number text);
 CREATE TABLE evidence(week_id uuid,confirmation text,order_number text,operation text,description text,center text,local text,included_in_rs boolean,planned_hh numeric,scheduled_date date);
 CREATE FUNCTION weekly_rs_activity_evidence(uuid) RETURNS SETOF evidence LANGUAGE sql STABLE AS $$SELECT * FROM evidence WHERE week_id=$1$$;
 CREATE TABLE sap_confirmation_rows(import_id uuid,week_id uuid,worksite_id uuid,confirmation text,work_center text,actual_work numeric,has_confirmation boolean,planning_code text,actual_start_date date,actual_end_date date);
 CREATE TABLE sap_confirmation_imports(id uuid,week_id uuid,worksite_id uuid,imported_at timestamptz);
 CREATE TABLE reports(week_id uuid,data jsonb);
 CREATE FUNCTION get_weekly_rs_report(uuid,text,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT data FROM reports WHERE week_id=$1$$;
 CREATE FUNCTION get_monthly_rs_weeks(p_worksite_id uuid,p_week_ids uuid[],p_local text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$DECLARE w weeks%ROWTYPE; d jsonb; selected_local text:=p_local; items jsonb:='[]'; BEGIN FOR w IN SELECT * FROM weeks WHERE id=ANY(p_week_ids) LOOP d:=public.get_weekly_rs_report(w.id,selected_local,NULL);items:=items||jsonb_build_array(d);END LOOP;RETURN items;END$$;
 INSERT INTO weeks VALUES('${w1}','${site}','S1','First','2026-11-23','2026-11-27','open'),('${w2}','${site}','S2','Second','2026-11-30','2026-12-04','open'),('${w3}','${site}','S3','Third','2026-12-07','2026-12-11','open'),('${wx}','${other}','Other','Other','2026-11-01','2026-11-05','open');`);
const archive=readFileSync(new URL('../supabase/migrations/20261023150000_weekly_rs_archive.sql',import.meta.url),'utf8');
for(const name of ['rs_archive_key','rs_archive_calculation']){
 const start=archive.indexOf('CREATE FUNCTION public.'+name+'(');const end=archive.indexOf('\n$$;',start);await pg.exec(archive.slice(start,end+4));
}
const sql=readFileSync(new URL('../docs/sql/rs-week-repetitions.sql',import.meta.url),'utf8');await pg.exec(sql);
const basis=(confirmation,work,center='CALD')=>({confirmation,order_number:'1234567890',operation:'440',center,work,source_data:{'TxtDesc.Oper.':'Descrição completa fixture'}});
const av=[{center:'CALD',specialty:'Caldeiraria',local:'ROTINA',hours:100}];
async function insert(table,columns,values){await pg.query(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${values.map((_,i)=>'$'+(i+1)).join(',')})`,values);}
for(const [week,rows] of [[w1,[basis('00123',17.6)]],[w2,[basis('123',17.6),basis('456',8.8)]],[w3,[basis('123',44)]],[wx,[basis('456',800)]]])await insert('weekly_rs_program_bases',['week_id','rows'],[week,rows]);
await insert('weekly_rs_availability',['week_id','rows'],[w2,av]);
await insert('sap_confirmation_imports',['id','week_id','worksite_id','imported_at'],[sid,w2,site,'2026-12-04T12:00:00Z']);
for(const [confirmation,work] of [['123',35.2],['456',4.4]])await insert('sap_confirmation_rows',['import_id','week_id','worksite_id','confirmation','work_center','actual_work','has_confirmation','planning_code'],[sid,w2,site,confirmation,'CALD',work,true,'1']);
const baseline={programBasis:{kind:'official'},availability:{rows:av},source:{id:sid},centers:[{center:'CALD',local:'ROTINA',programmed:26.4,completed:39.6,completedForRs:22,immediate:0}],programmed:26.4,completed:39.6,immediate:0,isFrozen:false,invalidPlannedHours:0,unresolvedLocal:0};
await insert('reports',['week_id','data'],[w2,baseline]);await insert('reports',['week_id','data'],[w1,{...baseline,centers:[]}]);
const read=async(exclude=false,week=w2,version=null)=>(await pg.query('SELECT get_weekly_rs_repetitions($1,NULL,$2,$3) d',[week,version,exclude])).rows[0].d;
let r=await read();assert.equal(r.programmed,26.4);assert.equal(r.repetitions.rows.length,1);assert.equal(r.repetitions.rows[0].first_week_code,'S1');assert.match(r.repetitions.rows[0].description,/Descrição completa/);
assert.equal(r.repetitions.rows[0].occurrences.length,2); // future S3 is not consulted
r=await read(true);assert.equal(r.programmed,26.4);assert.equal(r.completed,39.6);assert.equal(r.repetitions.rows[0].sap_week_count,1);assert.equal(r.repetitions.rows[0].eligible_for_exclusion,false);assert.equal(r.repetitions.rows[0].first_sap_week_code,'S2');
// Prior programming alone (including operational EXECUTADO) is never sufficient.
const oldSid='40000000-0000-4000-8000-000000000002';
await insert('sap_confirmation_imports',['id','week_id','worksite_id','imported_at'],[oldSid,w1,site,'2026-11-27T12:00:00Z']);
await insert('sap_confirmation_rows',['import_id','week_id','worksite_id','confirmation','work_center','actual_work','has_confirmation','planning_code'],[oldSid,w1,site,'00123','CALD',17.6,false,'1']);
assert.equal((await read(true)).programmed,26.4);
await pg.query('UPDATE sap_confirmation_rows SET has_confirmation=true,actual_work=0 WHERE import_id=$1',[oldSid]);assert.equal((await read(true)).programmed,26.4);
await pg.query('UPDATE sap_confirmation_rows SET actual_work=-17.6 WHERE import_id=$1',[oldSid]);assert.equal((await read(true)).programmed,26.4);
await pg.query('UPDATE sap_confirmation_rows SET actual_work=17.6 WHERE import_id=$1',[oldSid]);
r=await read(true);assert.equal(r.programmed,8.8);assert.equal(r.completed,4.4);assert.equal(r.centers[0].completedForRs,4.4);assert.equal(r.centers[0].immediate,0);
assert.equal(r.repetitions.rows[0].sap_week_count,2);assert.equal(r.repetitions.rows[0].first_sap_week_code,'S1');assert.equal(r.repetitions.rows[0].eligible_for_exclusion,true);
// Only latest detailed load counts, not all uploads accumulated together.
const revised='40000000-0000-4000-8000-000000000003';
await insert('sap_confirmation_imports',['id','week_id','worksite_id','imported_at'],[revised,w1,site,'2026-11-27T13:00:00Z']);
await insert('sap_confirmation_rows',['import_id','week_id','worksite_id','confirmation','work_center','actual_work','has_confirmation','planning_code'],[revised,w1,site,'00123','CALD',0,true,'1']);
assert.equal((await read(true)).programmed,26.4);
await pg.query('UPDATE sap_confirmation_rows SET actual_work=8.8 WHERE import_id=$1',[revised]);
await insert('sap_confirmation_rows',['import_id','week_id','worksite_id','confirmation','work_center','actual_work','has_confirmation','planning_code'],[revised,w1,site,'00123','CALD',8.8,true,'1']);
assert.equal((await read()).repetitions.rows[0].sap_week_count,2); // two SAP rows in S1 still mean one SAP week
await pg.query('UPDATE sap_confirmation_rows SET has_confirmation=false WHERE import_id=$1',[sid]);
assert.equal((await read(true)).repetitions.rows[0].eligible_for_exclusion,false); // current week not appropriated
await pg.query('UPDATE sap_confirmation_rows SET has_confirmation=true WHERE import_id=$1',[sid]);
await pg.query('UPDATE weekly_rs_program_bases SET rows=$1 WHERE week_id=$2',[[basis('999',8.8)],w1]);
assert.equal((await read(true)).programmed,26.4); // prior SAP outside prior programming does not qualify
await pg.query('UPDATE weekly_rs_program_bases SET rows=$1 WHERE week_id=$2',[[basis('123',17.6)],w1]);
assert.equal((await read(false,w1)).repetitions.rows.length,0); // no prior repetition, not the future week
await assert.rejects(read(true,wx),/Sem acesso/);
await pg.exec(`SELECT set_config('test.approved','no',false)`);await assert.rejects(read(),/Sem acesso/);await pg.exec(`SELECT set_config('test.approved','yes',false)`);
assert.equal((await pg.query('SELECT count(*)::int n FROM sap_confirmation_rows')).rows[0].n,5);
assert.equal((await pg.query('SELECT data FROM reports WHERE week_id=$1',[w2])).rows[0].data.programmed,26.4);
// Closed week must use its preserved program and SAP, not later changes to live rows.
await insert('weekly_rs_closures',['id','week_id','worksite_id','version','rules'],[cid,w2,site,1,{}]);
await insert('weekly_rs_closure_scopes',['closure_id','scope','data'],[cid,'ALL',baseline]);
await insert('weekly_rs_closure_items',['closure_id','kind','payload'],[cid,'program_basis',{rows:[basis('123',17.6),basis('456',8.8)]}]);
await insert('weekly_rs_closure_items',['closure_id','kind','payload'],[cid,'activity',{id:'60000000-0000-4000-8000-000000000099',planning_data:{'Confirmação':'123'},status:'NÃO EXECUTADO',observation:'Observação preservada',scheduled_date:'2026-12-01',is_immediate:false}]);
const sapRows=(await pg.query('SELECT * FROM sap_confirmation_rows WHERE week_id=$1',[w2])).rows;
for(const payload of sapRows)await insert('weekly_rs_closure_items',['closure_id','kind','payload'],[cid,'sap',payload]);
await pg.query('UPDATE weeks SET sap_closure_status=$1 WHERE id=$2',['closed',w2]);
await pg.query('UPDATE weekly_rs_program_bases SET rows=$1 WHERE week_id=$2',[[basis('999',999)],w2]);
await pg.query('UPDATE reports SET data=$1 WHERE week_id=$2',[{...baseline,isFrozen:true,frozenCalculation:{}},w2]);
r=await read(true);assert.equal(r.programmed,8.8);assert.equal(r.frozenCalculation.totals.programmed,8.8);assert.equal(r.frozenCalculation.totals.available,100);
assert.equal((await pg.query('SELECT data FROM weekly_rs_closure_scopes WHERE closure_id=$1',[cid])).rows[0].data.programmed,26.4);
const archivedDetails=(await pg.query('SELECT get_rs_repetition_operational_details($1,$2,1,0,50) d',[w2,'123'])).rows[0].d;
assert.equal(archivedDetails.archived,true);assert.equal(archivedDetails.rows[0].status,'NÃO EXECUTADO');assert.equal(archivedDetails.rows[0].observation,'Observação preservada');
// Operational daily splits in the same first week are retained and summed, not deduplicated.
await pg.query('DELETE FROM weekly_rs_program_bases WHERE week_id=$1',[w1]);
for(const date of ['2026-11-23','2026-11-24'])await insert('evidence',['week_id','confirmation','order_number','operation','description','center','local','included_in_rs','planned_hh','scheduled_date'],[w1,'123','1234567890','440','Daily split','CALD','ROTINA',true,8.8,date]);
for(let i=0;i<2;i++)await insert('activities',['id','week_id','is_immediate','planning_data'],[`60000000-0000-4000-8000-00000000000${i}`,w1,false,{'Confirmação':'00123',Trab:'8,8'}]);
await pg.query('UPDATE activities SET worksite_id=$1,status=$2,observation=$3,scheduled_date=$4 WHERE week_id=$5',[site,'EXECUTADO','Observação operacional completa','2026-11-23',w1]);
r=await read();assert.equal(r.repetitions.rows[0].occurrences[0].planned,17.6);
const details=(await pg.query('SELECT get_rs_repetition_operational_details($1,$2,NULL,0,1) d',[w1,'00123'])).rows[0].d;
assert.equal(details.total,2);assert.equal(details.rows.length,1);assert.equal(details.rows[0].status,'EXECUTADO');assert.match(details.rows[0].observation,/Observação operacional/);
await assert.rejects(pg.query('SELECT get_rs_repetition_operational_details($1,$2,NULL,0,50)',[wx,'123']),/Sem acesso/);
await pg.exec('SET ROLE anon');await assert.rejects(read(),/permission denied/);await pg.exec('RESET ROLE;SET ROLE authenticated');
await assert.rejects(pg.query('SELECT * FROM rs_repetition_program($1,NULL)',[w1]),/permission denied/);await pg.exec('RESET ROLE');
console.log('PASS: SAP-positive repeated weeks only, latest load, first SAP week preserved, daily splits, unchanged normal calculation, frozen sources, operational status/observations with pagination, cross-worksite and anonymous denial.');await pg.close();
