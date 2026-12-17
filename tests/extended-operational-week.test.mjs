import {test} from 'node:test';
import assert from 'node:assert/strict';
import {operationalWeekDates} from '../src/lib/operational-week.ts';
import {availabilityWeekDates,createAvailabilityCenter} from '../src/lib/new-availability-center.ts';
import {prepareAvailabilityReuse,zeroAvailabilityDays,availabilityJourneyDefaults,validateAvailability,calculateSpecialtyRealization} from '../src/lib/weekly-availability.ts';
const week={code:'052-2026',start_date:'2026-12-21',end_date:'2026-12-30'};
const working=['21','22','23','28','29','30'].map(d=>'2026-12-'+d),off=['24','25','26','27'].map(d=>'2026-12-'+d);
const row=(date,hours=8.8)=>({center:'CALD',local:'ROTINA',specialty:'Caldeiraria',date,hours,week:week.code});
test('six nonconsecutive workdays remain one operational week over ten calendar days',()=>{
 assert.equal(operationalWeekDates(week).length,10);assert.deepEqual(availabilityWeekDates(week),operationalWeekDates(week));
 const rows=createAvailabilityCenter([],week,{center:'CALD',local:'ROTINA',specialty:'Caldeiraria',days:availabilityWeekDates(week).map(date=>({date,hours:working.includes(date)?8.8:0}))});
 assert.deepEqual(validateAvailability(rows,week),[]);assert.equal(new Set(rows.map(r=>r.week)).size,1);
 assert.ok(Math.abs(rows.reduce((s,r)=>s+r.hours,0)-52.8)<1e-9); // Explicit existing HH is never silently reduced.
 assert.equal(Object.values(availabilityJourneyDefaults(rows,week)).filter(h=>h>0).length,6);
 const result=calculateSpecialtyRealization(rows,[{center:'CALD',local:'ROTINA',programmed:52.8,completed:52.8,completedForRs:52.8,immediate:0}],true);
 assert.ok(Math.abs(result.totals.available-52.8)<1e-9);assert.ok(Math.abs(result.result.rs-100)<1e-9);
});
test('zero nonworking days across all centers/locations without changing workdays or source',()=>{
 const source=[...working.map(d=>row(d)),row('2026-12-24',10),{...row('2026-12-21',17.6),center:'CALD_IARI',local:'IARI'}],original=JSON.stringify(source);
 const result=zeroAvailabilityDays(source,week,off);
 assert.equal(JSON.stringify(source),original);assert.ok(result.filter(r=>off.includes(r.date)).every(r=>r.hours===0));
 assert.equal(result.filter(r=>r.center==='CALD_IARI'&&off.includes(r.date)).length,4);
 assert.equal(result.find(r=>r.center==='CALD'&&r.date==='2026-12-21').hours,8.8);
 assert.throws(()=>zeroAvailabilityDays(source,week,['2026-12-31']),/fora/);
});
test('reuse supports extended targets and leaves ambiguous weekday patterns for explicit review',()=>{
 const source=['14','15','16','17','18'].map(d=>row('2026-12-'+d));
 assert.equal(prepareAvailabilityReuse(source,week).rows.length,10);
 const reused=prepareAvailabilityReuse([row('2026-12-14',8.8),row('2026-12-21',0)],week);
 assert.ok(Number.isNaN(reused.rows.find(r=>r.date==='2026-12-28').hours));
});
test('date bounds protect against invalid, reversed or excessive intervals',()=>{
 for(const interval of [{start_date:'2026-02-30',end_date:'2026-03-01'},{start_date:'2026-12-30',end_date:'2026-12-21'},{start_date:'2026-12-01',end_date:'2027-01-01'}])assert.throws(()=>operationalWeekDates(interval));
 assert.equal(operationalWeekDates({start_date:'2026-12-21',end_date:'2027-01-05'}).length,16);
});
