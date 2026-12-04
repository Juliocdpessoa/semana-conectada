import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildRsConference,compareConferenceWeeks} from '../src/lib/rs-conference-data.ts';

const source=(id,extra={})=>({week:{id,code:'Semana '+id,start_date:'2026-11-'+id.padStart(2,'0'),end_date:'2026-11-'+id.padStart(2,'0'),sap_closure_status:'open'},basis:[{confirmation:'00123',order_number:'2031000000',operation:'0440',work:17.6,center:'CALD',source_data:{'TxtDesc.Oper.':'Teste'}}],availability:[{center:'CALD',local:'ROTINA'}],activities:[{payload:{id:id+'a',scheduled_date:'2026-11-01',status:'EXECUTADO',observation:'Obs '+id,planning_data:{'Confirmação':'123',Local:'ROTINA'}}}],sap:[],hasSap:false,archived:false,...extra});
const sap=(actual,extra={})=>({confirmation:'000123',actual_work:actual,has_confirmation:true,...extra});
test('one occurrence per week, first positive SAP week preserved independently of status',()=>{
 const sources=[source('1'),source('2',{sap:[sap(8.8),sap(8.8)],hasSap:true}),source('3',{sap:[sap(17.6),sap(10,{has_confirmation:false}),sap(-1)],hasSap:true})];
 const [r]=buildRsConference(sources,['3'],null);
 assert.equal(r.repeatCount,2);assert.equal(r.sapWeeks,2);assert.equal(r.firstSapWeekId,'2');
 assert.deepEqual(r.occurrences.map(o=>o.actual),[0,17.6,17.6]);
 assert.equal(r.selectedHours['3'],17.6);assert.match(r.occurrences[0].status,/EXECUTADO/);
 assert.match(r.occurrences[2].observation,/Obs 3/);
});
test('SAP outside programming does not create an occurrence or count as duplicated',()=>{
 const [r]=buildRsConference([source('1',{basis:[],sap:[sap(88)],hasSap:true}),source('2'),source('3',{sap:[sap(17.6)],hasSap:true})],['3'],null);
 assert.equal(r.occurrences.length,2);assert.equal(r.sapWeeks,1);assert.equal(r.firstSapWeekId,'3');
});
test('daily splits keep all statuses and notes without multiplying official programmed HH',()=>{
 const one=source('1');one.activities.push({payload:{id:'b',scheduled_date:'2026-11-02',status:'NÃO EXECUTADO',observation:'Sem PT',planning_data:{'Confirmação':'00123'}}});
 const [r]=buildRsConference([one,source('2')],['1','2'],null);
 assert.equal(r.occurrences[0].planned,17.6);assert.match(r.occurrences[0].status,/NÃO EXECUTADO/);assert.match(r.occurrences[0].observation,/Sem PT/);
 assert.deepEqual(r.selectedHours,{'1':17.6,'2':17.6});
});
test('local filters candidate and selected HH, history stays whole; SERVIARI always IARI',()=>{
 const a=source('1'),b=source('2');b.basis.push({...b.basis[0],center:'SERVIARI',work:8.8});
 const [r]=buildRsConference([a,b],['2'],'IARI');
 assert.equal(r.selectedHours['2'],8.8);assert.ok(Math.abs(r.occurrences[1].planned-26.4)<1e-10);assert.equal(r.centers,'SERVIARI');
 assert.equal(buildRsConference([a,source('2')],['2'],'IARI').length,0);
});
test('operational fallback parses comma/hours, preserves unknown HH and archived evidence',()=>{
 const a=source('1',{basis:null,activities:[{payload:{planning_data:{'Confirmação':'123',Trab:'8,8 h',Local:'ROTINA',CenTrab:'CALD'}}}]});
 const b=source('2',{basis:null,archived:true,activities:[{payload:{planning_data:{'Confirmação':'123'},status:'ARQUIVADO',observation:'Congelado'},evidence:{confirmation:'123',planned_hh:17.6,center:'CALD',local:'ROTINA'}}]});
 const [r]=buildRsConference([a,b],['2'],null);assert.equal(r.occurrences[0].planned,8.8);assert.equal(r.occurrences[1].archived,true);assert.match(r.occurrences[1].status,/ARQUIVADO/);
 assert.throws(()=>buildRsConference([source('1',{basis:null,archived:true}),b],['2'],null),/evidência/);
});
test('no repeated-program record means no row; pure construction never mutates input',()=>{
 const a=source('1'),original=JSON.stringify(a);assert.deepEqual(buildRsConference([a],['1'],null),[]);assert.equal(JSON.stringify(a),original);
 assert.ok(compareConferenceWeeks(source('1').week,source('2').week)<0);
});
test('conference reader has explicit authorization, RLS, pinned source and bounded pagination without full RS calculation',()=>{
 const s=readFileSync(new URL('../src/lib/rs-conference.functions.ts',import.meta.url),'utf8');
 assert.match(s,/middleware\(\[requireSupabaseAuth\]\)/);assert.match(s,/can_access_sap/);assert.match(s,/can_access_worksite/);
 assert.match(s,/context.supabase/);assert.doesNotMatch(s,/supabaseAdmin|client.server|\.insert\(|\.update\(|get_weekly_rs_report|get_weekly_rs_repetitions/);
 assert.match(s,/range\(offset,offset\+999\)/);assert.match(s,/Math.min\(2,history.length\)/);
 assert.match(s,/sap_confirmation_rows!inner/);assert.match(s,/eq\('import_id',importId\)/);
 assert.match(s,/weekly_rs_closure_items/);assert.match(s,/eq\('closure_id',closure.id\)/);
 assert.match(s,/pagin|truncat/i);
});
