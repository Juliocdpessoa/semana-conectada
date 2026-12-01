import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('observation column and mobile preview are restricted to existing planning/admin gate',()=>{
 const source=read('src/routes/_authenticated/atividades.tsx');
 assert.match(source,/const isPlanning = session.roles.includes\("planning"\) \|\| session.roles.includes\("admin"\)/);
 assert.match(source,/\{isPlanning && <th[^>]*>Observações<\/th>\}/);
 assert.match(source,/\{isPlanning && <td[^>]*>[\s\S]*?<ActivityObservationCell value=\{r.observation\}/);
 assert.equal((source.match(/<ActivityObservationCell value=\{r.observation\}/g)??[]).length,2);
});
test('long text has bounded width and two-line height; full text is accessible without editing',()=>{
 const source=read('src/components/activity-observation-cell.tsx');
 assert.match(source,/line-clamp-2 max-h-10 overflow-hidden break-all/);
 assert.match(source,/max-h-64 overflow-y-auto whitespace-pre-wrap break-words/);
 assert.match(source,/PopoverTrigger asChild/);
 assert.match(source,/type="button" aria-label="Ler observações completas"/);
 assert.match(source,/if\(!value\?\.trim\(\)\)/);
 assert.doesNotMatch(source,/dangerouslySetInnerHTML|textarea|\.rpc\(|fetch\(|onBlur|onChange/);
 assert.equal((source.match(/>\{value\}</g)??[]).length,2);
 const page=read('src/routes/_authenticated/atividades.tsx');
 assert.match(page,/w-60 min-w-60 max-w-60/);assert.match(page,/w-56 min-w-0 max-w-56/);
});
