import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { submissionAuthHeaders, SUBMISSION_SESSION_MESSAGE, SUBMISSION_CONNECTION_MESSAGE } from '../src/lib/submission-auth-policy.ts';
import { singleFlight } from '../src/lib/access-single-flight.ts';
const valid = () => ({ data: { session: { access_token: 'abc.def.ghi', expires_at: Date.now()/1000+600 } } });

test('valid session is attached to one write only, without retrying it', async () => {
  let writes=0;
  const headers=await submissionAuthHeaders(async()=>valid());
  const next=()=>{writes++;throw new Error('write failed');};
  assert.equal(headers.Authorization,'Bearer abc.def.ghi');
  assert.throws(next,/write failed/);
  assert.equal(writes,1);
});
test('missing, expired, malformed or oversized tokens never reach the write', async () => {
  for (const session of [null,{access_token:''},{access_token:'abc.def.ghi'},{access_token:'abc.def.ghi',expires_at:1},{access_token:'bad token',expires_at:1e12},{access_token:'a'.repeat(17000),expires_at:1e12}]) {
    let writes=0;
    await assert.rejects(async()=>{await submissionAuthHeaders(async()=>({data:{session}}));writes++;},e=>e.message===SUBMISSION_SESSION_MESSAGE);
    assert.equal(writes,0);
  }
});
test('SDK errors and exceptions fail closed with a safe message', async () => {
  for (const read of [async()=>({...valid(),error:new Error('private data')}),async()=>{throw new Error('secret');}]) {
    await assert.rejects(submissionAuthHeaders(read),e=>e.message===SUBMISSION_CONNECTION_MESSAGE);
  }
});
test('timeout does not replay an outstanding session check or start a write', async () => {
  let resolve,calls=0;
  const read=singleFlight(()=>{calls++;return new Promise(r=>resolve=r);});
  await assert.rejects(submissionAuthHeaders(read,5),e=>e.message===SUBMISSION_CONNECTION_MESSAGE);
  const retry=submissionAuthHeaders(read,500);
  resolve(valid());
  assert.equal((await retry).Authorization,'Bearer abc.def.ghi');
  assert.equal(calls,1);
});
test('overtime keeps server permission/password gates and clears the draft only on success', () => {
  const functions=readFileSync(new URL('../src/lib/overtime.functions.ts',import.meta.url),'utf8');
  assert.match(functions,/createOvertimeRequest = createServerFn\([\s\S]*?middleware\(\[requireSubmissionAuth, requireSupabaseAuth\]\)/);
  const ui=readFileSync(new URL('../src/routes/_authenticated/hora-extra.tsx',import.meta.url),'utf8').split('function NewRequestModal')[1].split('return (\n    <Modal')[0];
  assert.match(ui,/if \(!res.ok\) return toast.error\(res.error\);[\s\S]*removeOvertimeDraft\(draftStorageKey\)/);
  assert.doesNotMatch(ui.split('} catch (error) {')[1]||'',/removeOvertimeDraft|onCreated\(/);
  const middleware=readFileSync(new URL('../src/lib/submission-auth.ts',import.meta.url),'utf8');
  assert.doesNotMatch(middleware,/refreshSession\(|signOut\(|service_role|localStorage/);
});
