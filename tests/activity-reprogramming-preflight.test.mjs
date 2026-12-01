import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {requiredReprogrammingChanges} from '../src/lib/activity-reprogramming.ts';
const text=readFileSync(new URL('../src/lib/activities.functions.ts',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=text.indexOf('  .handler(async ({ data, context }) => {',text.indexOf('export const bulkUpdateActivityPlanningFields'));
const body=text.slice(start+'  .handler(async ({ data, context }) => {'.length,text.indexOf('\n  });\n\nconst immediateSchema',start)).replace('const { supabaseAdmin } = await import("@/integrations/supabase/client.server");','const supabaseAdmin = admin;');
const js=ts.transpileModule('async function handler(data:any,context:any){'+body+'}',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const handler=new Function('requiredReprogrammingChanges','admin','getDateEditAccess','increasedCapacityOverloads','capacityWarningText',js+';return handler;');
const row={id:'task',week_id:'week',status:'EXECUTADO',scheduled_date:'2026-12-01',order_number:'123',description:'Atividade fixture',planning_data:{Op:'10'}};
const patch={id:'task',expectedVersion:4,fields:['scheduled_date'],expectedValues:{scheduled_date:'2026-12-01'},scheduledDate:'2026-12-02',ptNumber:null,ptColor:null,releaseType:null,pbs:null};
function setup(error=null){
 const calls=[];
 const admin={from:()=>({select:()=>({eq:async()=>({data:[{role:'planning'}],error:null})})})};
 const supabase={from:()=>({select:()=>({in:async()=>({data:error?null:[row],error})})}),rpc:async(name,args)=>{calls.push({name,args});return name==='patch_activity_planning_fields'?{data:{count:1,rows:[]},error:null}:{data:{rows:[]},error:null};}};
 return {calls,run:handler(requiredReprogrammingChanges,admin,async()=>({locked:false}),()=>[],()=>''),context:{supabase,userId:'fixture-user'}};
}
test('preflight requests justification without a capacity call or write',async()=>{
 const {run,context,calls}=setup();const result=await run({rows:[patch]},context);
 assert.equal(result.ok,false);assert.equal(result.needsReprogramming.length,1);assert.equal(result.needsReprogramming[0].operation,'10');assert.equal(calls.length,0);
});
test('only explicit justification is forwarded, retaining field intent and concurrency values',async()=>{
 const {run,context,calls}=setup();const result=await run({rows:[{...patch,reprogrammingReason:'Correção de data cadastrada'}]},context);
 assert.equal(result.ok,true);const write=calls.filter(c=>c.name==='patch_activity_planning_fields');assert.equal(write.length,1);
 assert.equal(write[0].args.p_rows[0].reprogramming_reason,'Correção de data cadastrada');assert.deepEqual(write[0].args.p_rows[0].fields,['scheduled_date']);assert.deepEqual(write[0].args.p_rows[0].expected_values,patch.expectedValues);
});
test('status lookup failure blocks date writes but does not turn into permission or password reset',async()=>{
 const {run,context,calls}=setup({message:'connection failure'});const result=await run({rows:[patch]},context);
 assert.equal(result.ok,false);assert.match(result.error,/Nenhuma data foi alterada/);assert.equal(calls.length,0);
});
