import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {uniqueImmediateReferences,toggleImmediateReference} from '../src/lib/immediate-reference.ts';
const rows=[{id:'old-a',order_number:'2031647610'},{id:'old-b',order_number:' 2031647610 '},{id:'new',order_number:'2031647611'}];
test('one option per order preserves previously linked IDs instead of merging or deleting historical rows',()=>{
 assert.deepEqual(uniqueImmediateReferences(rows,new Set()).map(r=>r.id),['old-a','new']);
 assert.deepEqual(uniqueImmediateReferences(rows,new Set(['old-b'])).map(r=>r.id),['old-b','new']);
 assert.deepEqual([...toggleImmediateReference(rows,new Set(['old-a','old-b','new']),'old-b')],['new']);
 assert.deepEqual([...toggleImmediateReference(rows,new Set(['new']),'old-b')],['new','old-b']);
 assert.equal(uniqueImmediateReferences([{id:'a',order_number:null},{id:'b',order_number:null}],new Set()).length,2);
});
test('both existing endpoints use one fixed caller-authenticated registration RPC, not a parallel catalogue',()=>{
 const source=readFileSync(new URL('../src/lib/activities.functions.ts',import.meta.url),'utf8');
 const section=source.slice(source.indexOf('const immediateSchema='),source.indexOf('const roleSchema ='));
 assert.equal((section.match(/\.middleware\(\[requireSupabaseAuth\]\)/g)||[]).length,2);
 assert.equal((section.match(/\.rpc\("register_simple_immediates"/g)||[]).length,2);
 assert.doesNotMatch(section,/\.insert\(|Date\.now|Math\.random|supabaseAdmin|scheduled_date|planning_data|area:|specialty:/);
});
test('manual form and download model have only order and description; old full imports cannot inject hours',()=>{
 const ui=readFileSync(new URL('../src/components/operational-imports.tsx',import.meta.url),'utf8');
 const form=ui.slice(ui.indexOf('function ImmediateModal('),ui.indexOf('function ImmediateImportModal('));
 assert.equal((form.match(/<Field label=/g)||[]).length,2);
 assert.ok(form.includes('Número da ordem'));assert.ok(form.includes('Descrição da imediata'));
 assert.doesNotMatch(form,/IMMEDIATE_COLUMNS\.map|planning_data|scheduled_date|type="date"/);
 assert.ok(ui.includes('aoa_to_sheet([["Ordem","Descrição"]])'));
 const importer=ui.slice(ui.indexOf('function ImmediateImportModal('));
 assert.ok(importer.includes('items.push({order_number:String(order).trim(),description:String(desc).trim()})'));
});
test('proposed migration guards roles/site/password, reuses existing rows, serializes duplicate submissions and stops mutating linked activities',()=>{
 const sql=readFileSync(new URL('../drizzle/proposed/simple-immediate-reference.sql',import.meta.url),'utf8');
 assert.match(sql,/password_reset_state/);assert.match(sql,/can_access_worksite\(auth.uid\(\),site\)/);
 assert.match(sql,/has_role\(auth.uid\(\),'planning'\)/);assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/ON CONFLICT\(week_id,source_key\) DO NOTHING/);
 assert.match(sql,/ORDER BY created_at,id LIMIT 1/);
 assert.doesNotMatch(sql,/CREATE TABLE|SECURITY DEFINER|DELETE FROM|SET status = 'EXECUTADO'/);
 assert.match(sql,/EXECUTE replace\(definition,old_block,/);
});
