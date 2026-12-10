import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('center TCoi table identifies SAP code 1 IARI and code 2 without filtering eligible rows in the browser',()=>{
 const s=readFileSync(new URL('../src/components/rs-center-immediate-tasks.tsx',import.meta.url),'utf8');
 assert.match(s,/TCoi SAP · Apropriações fora da programação/);
 assert.match(s,/"Código SAP"/);assert.match(s,/r.planning_code/);assert.match(s,/Fora da programação · IARI/);
 assert.match(s,/get_rs_center_immediate_tasks/);assert.match(s,/query.data.rows.map/);assert.doesNotMatch(s,/query.data.rows.filter/);
 assert.match(s,/p_offset:page\*50,p_limit:50/);assert.match(s,/colSpan=\{6\}/);assert.match(s,/query.data.totalHh/);
});
test('server rule keeps external code 1 limited to RPBC IARI and preserved closure rules',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261118190000_rs_external_code1_iari.sql',import.meta.url),'utf8');
 const detail=sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.get_rs_center_immediate_tasks'));
 assert.match(detail,/externalCode1Iari/);assert.match(detail,/52504243-0000-4000-8000-000000000001/);
 assert.match(detail,/planning_code'[\s\S]*?='1'[\s\S]*?='IARI'/);
 assert.match(detail,/NOT EXISTS\(SELECT 1 FROM program/);assert.match(detail,/has_confirmation/);assert.match(detail,/actual_work'[\s\S]*?>0/);
});
