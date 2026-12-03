import test from 'node:test';
import assert from 'node:assert/strict';
import {repetitionWeekTotals} from '../src/lib/rs-repetition-totals.ts';
test('totals displayed HH by week ID without mixing weeks or altering inputs',()=>{
 const weeks=[{id:'1',code:'S1'},{id:'2',code:'S2'}];
 const rows=[{weekId:'1',planned_hh:17.6},{weekId:'1',planned_hh:8.8},{weekId:'2',planned_hh:44}];
 const original=JSON.stringify({weeks,rows});
 const totals=repetitionWeekTotals(weeks,rows);
 assert.ok(Math.abs(totals[0].hours-26.4)<1e-10);assert.equal(totals[1].hours,44);
 assert.equal(JSON.stringify({weeks,rows}),original);
 assert.equal(repetitionWeekTotals(weeks,rows.filter(r=>r.weekId==='2'))[0].hours,0);
 assert.deepEqual(repetitionWeekTotals([],[]),[]);
});
