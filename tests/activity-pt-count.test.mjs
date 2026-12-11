import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizedActivityPt,countActivityPts,matchesActivityPtFilters} from '../src/lib/activity-pt-count.ts';
const task=(id,extra={})=>({id,pt_number:'22605123',status:'EXECUTADO',release_type:'PT',pt_color:'yellow',pbs:'13,16',area:'TUT',specialty:'CALD',scheduled_date:'2026-12-07',is_immediate:false,order_number:'2029662696',note_number:'123',description:'Pintura tubulação',reported_by_name:'Encarregado',planning_data:{'Gerência':'TUT','Localização':'Área A',CenTrab:'CALD','Gr pl':'ABC','Área op':'50',Op:'359',Subop:'10'},...extra});
test('same PT in operations 359 and 522 on Dec 7 counts once, not once per task/date/status',()=>{
 const a=task('a'),b=task('b',{planning_data:{...task('x').planning_data,Op:'522'}}),c=task('c',{scheduled_date:'2026-12-08',status:'CANCELADA'});
 assert.equal(countActivityPts([a,b,c],{}),1);assert.equal(countActivityPts([a,b,c],{dates:['2026-12-07']}),1);
 assert.equal(countActivityPts([a,b,task('d',{pt_number:'22605124'})],{}),2);
});
test('normalizes display punctuation and legacy markers; placeholders never become a PT',()=>{
 for(const pt of ['22.605.123','22.605.123 (*)','22.605.123 - AR',' 22605123 '])assert.equal(normalizedActivityPt(pt),'22605123');
 for(const pt of [null,'','NA','N/A','ATRE','(*)','—','abc'])assert.equal(normalizedActivityPt(pt),null);
 assert.equal(normalizedActivityPt('01234567'),'01234567');
});
test('every dropdown, search, SAP, confined-space and reprogramming filter scopes the count',()=>{
 const a=task('a');const good={search:'359',statuses:['EXECUTADO'],releaseTypes:['PT'],ptColors:['yellow'],areas:['tut'],locations:['Área A'],workCenters:['CALD'],planningGroups:['ABC'],gers:['TE'],dates:['2026-12-07'],origins:['programmed'],sapStatuses:['Confirmada no SAP'],sapStatusById:{a:'Confirmada no SAP'},confinedSpace:'yes',reprogrammedAfterExecution:'yes'};
 assert.equal(countActivityPts([a],good,new Set(['a']),true),1);
 const bad={search:'xyz',statuses:['CANCELADA'],releaseTypes:['PTT'],ptColors:['red'],areas:['HDT'],locations:['Área B'],workCenters:['SOLD'],planningGroups:['DEF'],gers:['CRA'],dates:['2026-12-08'],origins:['immediate'],sapStatuses:['Não confirmada no SAP'],confinedSpace:'no',reprogrammedAfterExecution:'no'};
 for(const [key,value] of Object.entries(bad))assert.equal(countActivityPts([a],{...good,[key]:value},new Set(['a']),true),0,key);
 assert.equal(countActivityPts([a],{sapStatuses:['x']},new Set(),false),1);
});
test('multiselect OR within a field, AND across fields; special values match established SQL',()=>{
 const a=task('a',{status:'PT EM ASSINATURA',release_type:null,planning_data:{...task('x').planning_data,'Localização':''}});
 assert.equal(countActivityPts([a],{statuses:['__PENDING_REPORT__'],releaseTypes:['__EMPTY__'],locations:['__EMPTY__'],workCenters:['SOLD','CALD']}),1);
 assert.equal(countActivityPts([task('p',{release_type:'PTT',pt_color:null})],{ptColors:['white']}),1);
 assert.equal(countActivityPts([task('p',{release_type:'ATRE',pt_color:'red'})],{ptColors:['red']}),0);
 assert.equal(matchesActivityPtFilters(task('a'),{search:'Pint%tubula_ão'},new Set(),false),true);
 assert.equal(matchesActivityPtFilters(task('a'),{search:'[invalid regex'},new Set(),false),false);
});
test('totals include more than a visible page and never mutate source rows',()=>{
 const rows=Array.from({length:120},(_,i)=>task(String(i),{pt_number:String(22000000+(i%70))}));const snapshot=JSON.stringify(rows);
 assert.equal(countActivityPts(rows,{}),70);assert.equal(JSON.stringify(rows),snapshot);
});
test('counter is fixed RLS read, RPBC-only, shares all filters/invalidation and never exposes raw records',()=>{
 const server=readFileSync(new URL('../src/lib/activity-pt-count.functions.ts',import.meta.url),'utf8');
 assert.match(server,/requireSupabaseAuth/);assert.match(server,/context.supabase/);assert.match(server,/can_access_worksite/);assert.match(server,/can_view_activity_sap/);
 assert.match(server,/eq\('worksite_id',week.worksite_id\)/);assert.match(server,/range\(offset,offset\+999\)/);
 assert.doesNotMatch(server,/supabaseAdmin|\.insert\(|\.update\(|get_weekly_rs_report/);assert.match(server,/return \{count:countActivityPts/);
 const ui=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
 assert.ok(ui.indexOf('label="Quantidade de PT\'s"')>ui.indexOf('label="Canceladas"'));assert.ok(ui.indexOf('label="Quantidade de PT\'s"')<ui.indexOf('label="HH programado"'));
 assert.match(ui,/'unique-pt-count', serverActivityFilters, session.userId, session.worksiteId/);assert.match(ui,/filters:serverActivityFilters/);
 assert.match(ui,/ptCount.isError \? "Indisponível"/);assert.doesNotMatch(ui,/ptCount.data\?\.count\s*\?\?\s*0/);
 assert.match(ui,/label="Quantidade de PT's" tone="softGreen"/);
 assert.ok(ui.includes('className="min-w-0 [&>.surface-card]:h-full"'));
 const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
 assert.match(css,/\.kpi-card-soft-green\s*\{\s*background: #edf8ee;/);assert.match(css,/\.dark \.kpi-card-soft-green/);
});
