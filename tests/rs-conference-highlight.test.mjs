import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isRepeatedSapOccurrence} from '../src/lib/rs-conference-highlight.ts';
test('all positive repeated SAP weeks are highlighted, including the first and unselected weeks',()=>{
 for(const actual of [8.8,17.6,35.2])assert.equal(isRepeatedSapOccurrence(3,actual),true);
 for(const [weeks,actual] of [[0,0],[1,17.6],[3,0],[3,-1]])assert.equal(isRepeatedSapOccurrence(weeks,actual),false);
});
test('visual highlighting does not depend on first week, selection, or exclusion checkbox',()=>{
 const s=readFileSync(new URL('../src/components/rs-repetitions.tsx',import.meta.url),'utf8');
 assert.match(s,/isRepeatedSapOccurrence\(row.sapWeeks,o.actual\)/);
 assert.match(s,/bg-red-50 hover:bg-red-100 dark:bg-red-950\/30/);
 assert.doesNotMatch(s,/bg-primary\/5|destacadas em verde/);
 assert.match(s,/Primeira apropriação · preservada/);
 assert.match(s,/enabled:open&&weeks.length>0/);
});
