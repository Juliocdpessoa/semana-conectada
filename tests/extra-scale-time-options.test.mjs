import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
test('16:30 and 16:54 are shared entry/departure options for overtime',()=>{
 const source=fs.readFileSync(new URL('../src/routes/_authenticated/hora-extra.tsx',import.meta.url),'utf8');
 const options=source.match(/const departureTimeOptions = \[([\s\S]*?)\];/)[1];
 for(const time of ['16:30','16:54'])assert.ok(options.includes('"'+time+'"'));
 assert.ok(source.includes('const entryTimeOptions = ["17:18", ...departureTimeOptions]'));
});
test('16:30 and 16:54 are available for shift entry and departure in create/edit',()=>{
 const source=fs.readFileSync(new URL('../src/routes/_authenticated/mudanca-de-escala.tsx',import.meta.url),'utf8');
 for(const name of ['ENTRY_TIME_OPTIONS','DEPARTURE_TIME_OPTIONS']){
  const options=source.match(new RegExp('const '+name+' = \\[([^\\]]*)\\]'))[1];
  for(const time of ['16:30','16:54'])assert.ok(options.includes('"'+time+'"'));
  assert.equal(source.split('options={'+name+'}').length-1,2);
 }
});
