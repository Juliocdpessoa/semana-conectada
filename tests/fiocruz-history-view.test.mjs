import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ui=fs.readFileSync(new URL('../src/components/continuous-activities.tsx',import.meta.url),'utf8');
test('Fiocruz history shows audit entries without source panel',()=>{
 const history=ui.slice(ui.indexOf('{history&&<Modal'));
 assert.ok(history.includes('Histórico de alterações'));
 assert.ok(history.includes('h.actor_name'));
 assert.ok(history.includes('h.changed_at'));
 assert.ok(history.includes('h.previous_data'));
 assert.ok(history.includes('h.new_data'));
 assert.ok(!ui.includes('historyOrigin'));
 assert.ok(!history.includes('Origem:'));
 assert.ok(!history.includes('Valores originais da planilha'));
 assert.ok(ui.includes('.eq("worksite_id",session.worksiteId).eq("record_id",r.id)'));
});
