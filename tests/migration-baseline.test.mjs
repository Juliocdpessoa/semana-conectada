import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {readMigrationFiles} from 'drizzle-orm/migrator';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const json=path=>JSON.parse(read(path));
const root='drizzle/legacy-migrations-20261213/';
const baseline=json(root+'production-baseline.json');
const journal=json('drizzle/migrations/meta/_journal.json');
const hash=sql=>createHash('sha256').update(sql).digest('hex');
test('seven original applied migrations match production ledger, without invented applied records',()=>{
 assert.equal(baseline.appliedLedger.length,7);
 const original=json(root+'_journal.before-baseline.json');
 assert.deepEqual(journal.entries.slice(0,7),original.entries.slice(0,7));
 for(let i=0;i<7;i++){
  const entry=journal.entries[i],record=baseline.appliedLedger[i];
  assert.equal(entry.when,record.created_at);
  assert.equal(hash(read('drizzle/migrations/'+entry.tag+'.sql')),record.hash);
 }
});
test('all 37 untracked historical SQL files are preserved and excluded from active queue',()=>{
 const manifest=json(root+'manifest.json');assert.equal(manifest.entries.length,37);
 for(const entry of manifest.entries){
  assert.equal(hash(read(root+entry.tag+'.sql')),entry.sha256,entry.tag);
  assert.ok(!journal.entries.some(active=>active.tag===entry.tag));
 }
 const activeSql=readdirSync(new URL('../drizzle/migrations/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort();
 assert.deepEqual(activeSql,journal.entries.map(e=>e.tag+'.sql').sort());
});
test('real Drizzle migration reader sees leader rule registered once and no pending migration after application',()=>{
 const migrations=readMigrationFiles({migrationsFolder:new URL('../drizzle/migrations',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')});
 const ledger=json(root+'leader-applied-ledger.json').entries;
 assert.deepEqual(ledger.slice(0,7),baseline.appliedLedger);
 const last=Math.max(...ledger.map(r=>r.created_at));
 const pending=migrations.filter(m=>m.folderMillis>last);
 assert.equal(pending.length,0);
 assert.equal(journal.entries[7].idx,7);
 assert.equal(journal.entries[7].tag,'0007_leader_nonexecution_observation');
 assert.equal(migrations.filter(m=>m.sql.join('').includes('CREATE OR REPLACE FUNCTION public.is_exclusive_activity_leader()')).length,1);
 for(let i=7;i<ledger.length;i++)assert.equal(hash(read('drizzle/migrations/'+journal.entries[i].tag+'.sql')),ledger[i].hash);
});
