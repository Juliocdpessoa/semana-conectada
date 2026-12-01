import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
const cell=source.slice(source.indexOf('function PlanningGridCell('),source.indexOf('function WeeklyActivitiesPage('));
const changeBody=cell.slice(cell.indexOf('            const next = event.target.value;'),cell.indexOf('\n          onBlur='));
const blurBody=cell.slice(cell.indexOf('            if (committedOnChange.current)'),cell.indexOf('\n          onKeyDown='));
function setup(field='scheduled_date',commitDateOnChange=true){
 const calls=[];
 const focusedValue={current:'2026-12-01'},cellDirty={current:false},committedOnChange={current:false};
 const names=['field','commitDateOnChange','focusedValue','cellDirty','committedOnChange','onChange','onCommit','onCancelEdit'];
 const args=[field,commitDateOnChange,focusedValue,cellDirty,committedOnChange,v=>calls.push(['draft',v]),(...v)=>calls.push(['commit',...v]),()=>calls.push(['cancel'])];
 const compile=body=>new Function(...names,'event',body.slice(0,body.lastIndexOf('}}')));
 return {calls,change:(value,valid=true)=>compile(changeBody)(...args,{target:{value,validity:{valid}}}),blur:value=>compile(blurBody)(...args,{target:{value}})};
}
test('executed date selection commits before blur, and dialog blur neither duplicates nor cancels',()=>{
 const s=setup();s.change('2026-12-02');
 assert.deepEqual(s.calls,[['draft','2026-12-02'],['commit','2026-12-02','2026-12-01']]);
 s.blur('2026-12-02');assert.equal(s.calls.length,2);
});
test('ordinary dates and PT keep blur commit, incomplete date does not open confirmation',()=>{
 for(const [field,immediate] of [['scheduled_date',false],['pt_number',true]]){
  const s=setup(field,immediate);s.change('2026-12-02');assert.equal(s.calls.length,1);s.blur('2026-12-02');assert.equal(s.calls[1][0],'commit');
 }
 const invalid=setup();invalid.change('2026-12-02',false);assert.equal(invalid.calls.length,1);
 const same=setup();same.change('2026-12-01');assert.equal(same.calls.length,1);
});
test('removing an executed date also requests confirmation immediately',()=>{
 const s=setup();s.change('');assert.deepEqual(s.calls[1],['commit','','2026-12-01']);s.blur('');assert.equal(s.calls.length,2);
});
