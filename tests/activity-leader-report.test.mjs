import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {isExclusiveActivityLeader,activityLeaderReportError} from '../src/lib/activity-leader-report-policy.ts';
test('exclusive leader requires a nonblank observation only for non-execution',()=>{
 assert.equal(isExclusiveActivityLeader(['leader']),true);
 assert.equal(isExclusiveActivityLeader(['leader','leader']),true);
 assert.match(activityLeaderReportError(['leader'],'NÃO EXECUTADO',null,' \n '),/observações/);
 assert.equal(activityLeaderReportError(['leader'],'NÃO EXECUTADO',null,'Área não liberada.'),null);
 assert.equal(activityLeaderReportError(['leader'],'EXECUTADO',null,null),null);
 assert.match(activityLeaderReportError(['leader'],'NÃO EXECUTADO','01 - ATRASO NA EXECUÇÃO','Motivo'),/justificativa padrão/);
});
test('planning/admin/manager/operation and combined roles retain their existing rules',()=>{
 for(const roles of [['planning'],['admin'],['manager'],['operation'],['leader','planning'],['leader','admin'],['leader','manager'],['leader','operation'],[]]){
  assert.equal(isExclusiveActivityLeader(roles),false);
  assert.equal(activityLeaderReportError(roles,'NÃO EXECUTADO','01 - ATRASO NA EXECUÇÃO',null),null);
 }
});
const source=readFileSync(new URL('../src/lib/activities.functions.ts',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function handler(name,endMarker){
 const start=source.indexOf('.handler(',source.indexOf('export const '+name))+9;
 const end=source.indexOf(endMarker,start);
 const expression=source.slice(start,end).trim().slice(0,-2);
 const compiled=ts.transpileModule('const handler='+expression+';return handler;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
 return new Function('REQUIRES_JUSTIFICATION','OPERATION_WORKFLOW_STATUSES','PLANNING_WORKFLOW_STATUSES','activityUpdateScope','isExclusiveActivityLeader','activityLeaderReportError',compiled)(new Set(['NÃO EXECUTADO','CANCELADA']),new Set(['PT EM ASSINATURA','PT PRÉ-EMITIDA']),new Set(['PT EM ASSINATURA','PT PRÉ-EMITIDA']),roles=>roles.some(r=>['leader','planning','admin','manager'].includes(r))?'full':roles.includes('operation')?'operation':'readonly',isExclusiveActivityLeader,activityLeaderReportError);
}
for(const [name,end] of [['updateActivity','\n\nconst bulkSchema'],['bulkUpdateActivities','\n\nconst activityPlanningFieldsSchema']]){
 test(name+' enforces the actual caller roles before single/bulk writes',async()=>{
  const run=handler(name,end);
  async function call(roles,status,justification,observation){
   const writes=[];
   const db={from(table){const q={select(){return q},eq(){return q},maybeSingle(){return q},then(resolve,reject){return Promise.resolve({data:table==='user_roles'?roles.map(role=>({role})):{id:'a',week_id:'w',status:'Sem apontamento',is_immediate:false},error:null}).then(resolve,reject)}};return q;},async rpc(name,args){writes.push({name,args});return {data:1,error:null}}};
   return {result:await run({data:{activityId:'a',expectedVersion:1,rows:[{id:'a',expectedVersion:1}],status,justification,observation,immediateActivityIds:[]},context:{supabase:db,userId:'actor'}}),writes};
  }
  let r=await call(['leader'],'NÃO EXECUTADO',null,'  ');assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);
  r=await call(['leader'],'NÃO EXECUTADO','01 - ATRASO NA EXECUÇÃO','Motivo');assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);
  r=await call(['leader'],'NÃO EXECUTADO',null,'Motivo');assert.equal(r.result.ok,true);assert.equal(r.writes[0].args.p_justification,null);assert.equal(r.writes[0].args.p_observation,'Motivo');
  r=await call(['leader'],'EXECUTADO',null,null);assert.equal(r.result.ok,true);
  for(const role of ['planning','admin','manager']){
   r=await call([role],'NÃO EXECUTADO',null,'Motivo');assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);
   r=await call([role],'NÃO EXECUTADO','01 - ATRASO NA EXECUÇÃO',null);assert.equal(r.result.ok,true);
  }
  r=await call(['operation'],'NÃO EXECUTADO',null,'Motivo');assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);
 });
}
test('both dialogs hide the standard reasons only for exclusive leaders, and mark observations required',()=>{
 const ui=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
 assert.equal((ui.match(/leaderOnly=\{isLeaderOnly\}/g)||[]).length,2);
 assert.equal((ui.match(/!statusOnly && !leaderOnly &&/g)||[]).length,2);
 assert.equal((ui.match(/required=\{needsObservation\}/g)||[]).length,4);
 assert.equal((ui.match(/justification: leaderOnly && status === 'NÃO EXECUTADO' \? null/g)||[]).length,2);
});
test('migration is registered, caller-only, guarded and preserves original classification and immediate links',()=>{
 const sql=readFileSync(new URL('../drizzle/migrations/0044_leader_nonexecution_observation.sql',import.meta.url),'utf8');
 const journal=JSON.parse(readFileSync(new URL('../drizzle/migrations/meta/_journal.json',import.meta.url),'utf8'));
 assert.equal(journal.entries.at(-1).tag,'0044_leader_nonexecution_observation');
 assert.match(sql,/role<>'leader'/);assert.match(sql,/user_id=auth.uid\(\)/);
 assert.match(sql,/migration stopped/);assert.match(sql,/activities.status=''NÃO EXECUTADO'' THEN activities.justification/);
 assert.match(sql,/OLD.status=''NÃO EXECUTADO'' THEN OLD.justification/);
 assert.match(sql,/OLD.planning_data->''__linked_immediate_ids''/);
 assert.doesNotMatch(sql,/UPDATE public.activities|DELETE FROM|DISABLE TRIGGER|ALTER POLICY|bulk_update_activity_reports_v2/);
});
