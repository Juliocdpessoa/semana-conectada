import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workdayReference} from '../src/lib/workday-reference.ts';
import {availabilityJourneyDefaults,prepareAvailabilityReuse} from '../src/lib/weekly-availability.ts';
test('company journey changes by service date on December 21, not by viewing date',()=>{
 assert.deepEqual(workdayReference('2026-12-20'),{hours:8.8,departure:'17:18'});
 assert.deepEqual(workdayReference('2026-12-21'),{hours:8.4,departure:'16:54'});
 assert.deepEqual(workdayReference('2027-01-04'),{hours:8.4,departure:'16:54'});
});
test('week 52 suggests 50.4 hours for the six actual working days and does not mutate HH',()=>{
 const week={start_date:'2026-12-21',end_date:'2026-12-30'};
 const dates=['21','22','23','28','29','30'].map(d=>'2026-12-'+d),rows=dates.map(date=>({center:'CALD',date,hours:88,local:'ROTINA',specialty:'Caldeiraria',week:'052-2026'}));
 const before=JSON.stringify(rows),days=availabilityJourneyDefaults(rows,week);
 assert.ok(Math.abs(Object.values(days).reduce((s,h)=>s+h,0)-50.4)<1e-9);
 assert.ok(dates.every(d=>days[d]===8.4));assert.equal(days['2026-12-25'],0);assert.equal(JSON.stringify(rows),before);
});
test('historical weeks keep 44-hour suggested journeys and mixed dates respect the boundary',()=>{
 const old=availabilityJourneyDefaults([],{start_date:'2026-12-14',end_date:'2026-12-18'});
 assert.equal(Object.values(old).reduce((s,h)=>s+h,0),44);
 const mixed=availabilityJourneyDefaults([],{start_date:'2026-12-18',end_date:'2026-12-22'});
 assert.equal(mixed['2026-12-18'],8.8);assert.equal(mixed['2026-12-21'],8.4);assert.equal(mixed['2026-12-20'],0);
});
test('reuse into the new period adjusts full-day headcounts without modifying old records',()=>{
 const source=[{center:'CALD',date:'2026-12-14',hours:88,local:'ROTINA',specialty:'Caldeiraria',week:'051-2026'}],original=JSON.stringify(source);
 const result=prepareAvailabilityReuse(source,{code:'052-2026',start_date:'2026-12-21',end_date:'2026-12-30'});
 assert.equal(result.rows.find(r=>r.date==='2026-12-21').hours,84);assert.equal(result.rows.find(r=>r.date==='2026-12-28').hours,84);assert.equal(JSON.stringify(source),original);
 const partial=prepareAvailabilityReuse([{...source[0],hours:4.5}],{code:'052-2026',start_date:'2026-12-21',end_date:'2026-12-21'});
 assert.ok(Number.isNaN(partial.rows[0].hours));assert.equal(partial.missing,1);
});
