import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {immediateOrderCatalogue} from '../src/lib/immediate-reference.ts';

test('registration metadata belongs to the original representative, not later editors or duplicate rows',()=>{
 const rows=[{id:'a',order_number:'123',description:'Original',created_at:'2026-12-17T10:00:00Z',creator_name:'Maria'},{id:'b',order_number:'123',description:'Outra operação',created_at:'2026-12-17T11:00:00Z',creator_name:'João'}];
 const [order]=immediateOrderCatalogue(rows);
 assert.equal(order.createdAt,rows[0].created_at);assert.equal(order.createdByName,'Maria');
 const [legacy]=immediateOrderCatalogue([{id:'old',order_number:'456',description:'Antiga',created_at:null,creator_name:null}]);
 assert.equal(legacy.createdAt,null);assert.equal(legacy.createdByName,null);
 const server=readFileSync(new URL('../src/lib/immediate-orders.functions.ts',import.meta.url),'utf8');
 assert.ok(server.includes("select('id,full_name').in('id',creators.slice(i,i+100))"));
 assert.ok(!server.includes('reported_by_name'));assert.ok(!server.includes('updated_by'));
});
test('immediate card counts orders, not operation rows or SAP appropriations',()=>{
 const rows=[{id:'a',order_number:'2031647610',description:'Descrição original'},{id:'b',order_number:' 2031647610 ',description:'Outra operação'},{id:'c',order_number:'2031647611',description:'Outra ordem'},{id:'d',order_number:null,description:'Sem ordem'}];
 const before=JSON.stringify(rows),orders=immediateOrderCatalogue(rows);
 assert.deepEqual(orders,[{orderNumber:'2031647610',description:'Descrição original'},{orderNumber:'2031647611',description:'Outra ordem'}]);
 assert.equal(JSON.stringify(rows),before);assert.deepEqual(immediateOrderCatalogue([]),[]);
});
test('registered-order query is bounded, caller-authenticated, fully paged and scoped to week/site',()=>{
 const server=readFileSync(new URL('../src/lib/immediate-orders.functions.ts',import.meta.url),'utf8');
 assert.match(server,/middleware\(\[requireSupabaseAuth\]\)/);
 assert.match(server,/context.supabase/);assert.match(server,/can_access_worksite/);
 assert.match(server,/\.eq\('week_id',data.weekId\)\.eq\('worksite_id',week.data.worksite_id\)\.eq\('is_immediate',true\)/);
 assert.match(server,/readAllPages/);assert.match(server,/range\(offset,offset\+size-1\)/);
 assert.match(server,/AbortSignal.timeout\(15000\)/);
 assert.doesNotMatch(server,/\.insert\(|\.update\(|supabaseAdmin|sap_confirmation|weekly_rs|scheduled_date|status:/);
});
test('card and four-column modal share the weekly registry, with no substituted SAP counter',()=>{
 const ui=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
 assert.match(ui,/queryKey:\['activities',activeWeek.data\?\.id,'registered-immediate-orders',session.userId,session.worksiteId\]/);
 assert.match(ui,/getImmediateOrders\(\{data:\{weekId:activeWeek.data!\.id\},signal\}\)/);
 assert.match(ui,/label="Ordens imediatas" value=\{immediateOrders.isError\?'Indisponível':immediateOrders.isPending\?'…':immediateOrders.data.length\}/);
 assert.ok(!ui.includes('setSapUnprogrammedOpen("IMEDIATA")'));
 assert.match(ui,/onClick=\{\(\)=>setImmediateOrdersOpen\(true\)\}/);
 assert.match(ui,/<ImmediateOrdersModal rows=\{immediateOrders.data\?\?\[\]\}/);
 assert.ok(ui.includes('value={effectiveOutsideSchedule.unprogrammedCount}'));
 const modal=readFileSync(new URL('../src/components/immediate-orders-modal.tsx',import.meta.url),'utf8');
 assert.equal((modal.match(/<th className=/g)||[]).length,4);
 assert.match(modal,/>Responsável<\/th>/);assert.match(modal,/>Data de cadastro<\/th>/);
 assert.match(modal,/>Ordem<\/th>/);assert.match(modal,/>Descrição<\/th>/);
 assert.doesNotMatch(modal,/HH real|Confirmação<|Oper \/ Sub|planning_code|actual_work/);
 assert.match(modal,/isError\?/);assert.match(modal,/role="alert"/);assert.match(modal,/onRetry/);
});
