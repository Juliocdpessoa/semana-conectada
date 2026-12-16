import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewContinuousImport,orderReference} from '../src/lib/continuous-import-review.ts';
import {continuousKey} from '../src/lib/continuous-activities.ts';
const source=(os,data={},line=2)=>({key:'legacy',line,data:{os,description:'Serviço',...data}});
const existing=(os,data={})=>({id:'record',version:4,data:{os,description:'Serviço',...data}});
const fields=['os','description','ss','status','notes','budget'];
test('reference is OS regardless of description, SS and budget changes',()=>{
 const [r]=reviewContinuousImport([source('123',{ss:'NEW',budget:'2',description:'Nova'})],[existing('123',{ss:'OLD',budget:'1'})],fields);
 assert.equal(r.kind,'update');assert.equal(r.existing.id,'record');assert.equal(r.existing.version,4);assert.deepEqual(r.changes,['description','ss','budget']);
 assert.equal(continuousKey({os:'00123',ss:'A'}),continuousKey({os:123,ss:'B'}));
});
test('new, unchanged and empty replacement are distinguished',()=>{
 assert.equal(reviewContinuousImport([source('1')],[],fields)[0].kind,'new');
 assert.equal(reviewContinuousImport([source('1')],[existing('1')],fields)[0].kind,'unchanged');
 assert.deepEqual(reviewContinuousImport([source('1',{notes:null})],[existing('1',{notes:'Antiga'})],fields)[0].changes,['notes']);
});
test('missing OS, duplicate file OS and duplicate existing OS are blocked',()=>{
 assert.equal(reviewContinuousImport([source(null)],[],fields)[0].kind,'blocked');
 assert.ok(reviewContinuousImport([source('001'),source('1',{},3)],[],fields).every(r=>r.kind==='blocked'));
 assert.equal(reviewContinuousImport([source('1')],[existing('1'),{...existing('1'),id:'other'}],fields)[0].kind,'blocked');
});
test('absent database records never become deletion proposals and inputs are immutable',()=>{
 const incoming=[source('1')],db=[existing('1'),existing('2')],before=JSON.stringify([incoming,db]);
 assert.equal(reviewContinuousImport(incoming,db,fields).length,1);assert.equal(JSON.stringify([incoming,db]),before);
 assert.equal(orderReference(' 0001 '),'1');assert.equal(orderReference('AB-01'),'AB-01');
});
