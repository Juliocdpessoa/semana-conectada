import test from 'node:test';import assert from 'node:assert/strict';
import {overtimeEditPatch} from '../src/lib/overtime-edit-policy.ts';
import {readFileSync} from 'node:fs';
const data={expectedVersion:4,pt_number:'atre',order_number:'0123456789',service_description:'Serviço',justification:'Justificativa',overtime_date:'2026-12-04',entry_time:'17:18',departure_time:'20:00',needs_snack:true,needs_transport:true};
test('measurement/admin may complete scale business fields without changing schedule or approval',()=>{
 const patch=overtimeEditPatch(data,'scale_change','actor',true);
 assert.equal(patch.order_number,'0123456789');assert.equal(patch.pt_number,'ATRE');assert.equal(patch.service_description,'Serviço');assert.equal(patch.justification,'Justificativa');assert.equal(patch.version,5);assert.equal(patch.pt_updated_by,'actor');
 for(const key of ['overtime_date','entry_time','departure_time','needs_transport','needs_snack','status','decided_by','requester_user_id','source_scheduled_transport_id'])assert.ok(!Object.hasOwn(patch,key));
});
test('other existing scale editors remain PT-only even with forged business fields',()=>{
 assert.deepEqual(overtimeEditPatch(data,'scale_change','actor',false),{pt_number:'ATRE',pt_updated_by:'actor',version:5});
});
test('manual requests retain existing fields and PT omission never clears stored PT',()=>{
 const patch=overtimeEditPatch({...data,pt_number:undefined},'manual','actor',true);
 assert.equal(patch.order_number,data.order_number);assert.equal(patch.overtime_date,data.overtime_date);assert.equal(patch.departure_time,data.departure_time);assert.ok(!Object.hasOwn(patch,'pt_number'));assert.ok(!Object.hasOwn(patch,'pt_updated_by'));
});
test('export includes measurement editing without deletion, and server determines scale privileges',()=>{
 const ui=readFileSync(new URL('../src/routes/_authenticated/hora-extra.tsx',import.meta.url),'utf8');
 const server=readFileSync(new URL('../src/lib/overtime.functions.ts',import.meta.url),'utf8');
 assert.match(ui,/canManageRequests=\{canManageDailyRequests \|\| isMeasurementControl\}/);
 assert.match(ui,/canDeleteRequests=\{canManageDailyRequests\}/);
 assert.match(ui,/editRoles.includes\("measurement_control"\) \|\| editRoles.includes\("admin"\)/);
 assert.match(server,/overtimeEditPatch\(data, access.request.source_type, userId, info.isMeasurementControl \|\| info.isAdmin\)/);
 assert.match(server,/\.eq\("worksite_id", info.worksiteId\)/);assert.match(server,/\.eq\("version", data.expectedVersion\)/);
});
