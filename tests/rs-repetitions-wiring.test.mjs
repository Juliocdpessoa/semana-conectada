import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('comparison is opt-in, included in each query identity, and does not replace normal report RPCs',()=>{
 const source=read('src/components/weekly-realization-panel.tsx');
 assert.match(source,/\[excludeRepetitions, setExcludeRepetitions\] = useState\(false\)/);
 assert.match(source,/"weekly-rs", userId, worksiteId, week.id, mode, local, version, excludeRepetitions/);
 assert.match(source,/"selected-weeks-rs", userId, worksiteId, settled, local, excludeRepetitions/);
 assert.match(source,/excludeRepetitions \? "get_weekly_rs_repetitions" : "get_weekly_rs_report"/);
 assert.match(source,/excludeRepetitions \? "get_monthly_rs_repetition_weeks" : "get_monthly_rs_weeks"/);
 assert.match(source,/excludeRepetitions \? <p[\s\S]*?fechamento[\s\S]*?: <WeeklyRsArchive/);
 assert.match(read('src/components/rs-weekly-evolution.tsx'),/local, excludeRepetitions\]/);
});
test('conference is lazy, user/worksite scoped, searchable and contains bounded description plus full detail',()=>{
 const source=read('src/components/rs-repetitions.tsx');
 assert.match(source,/enabled:open/);assert.match(source,/userId,worksiteId,ids,local,version/);
 assert.match(source,/line-clamp-2/);assert.match(source,/Ver ocorrências/);assert.match(source,/Descrição da tarefa/);
 assert.doesNotMatch(source,/integrations\/supabase\/client|\.insert\(|\.update\(/);
});
test('new SQL is read-only on business records and all public reads enforce SAP and worksite access',()=>{
 const sql=read('docs/sql/rs-week-repetitions.sql');
 assert.doesNotMatch(sql,/\b(INSERT INTO|UPDATE public\.|DELETE FROM|TRUNCATE)\b/i);
 assert.match(sql,/can_access_sap\(auth.uid\(\)\)/);assert.match(sql,/can_access_worksite\(auth.uid\(\),w.worksite_id\)/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public.rs_repetition_program\(uuid,uuid\) FROM PUBLIC,anon,authenticated/);
 assert.match(sql,/h.worksite_id=w.worksite_id/);assert.match(sql,/first-week-within-worksite-v1/);
 assert.match(sql,/history_sources AS MATERIALIZED/);assert.match(sql,/Historical comparison needs only confirmation and HH/);
});
