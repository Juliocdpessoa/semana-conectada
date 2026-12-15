import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
test('standard non-execution justification is shown below the status on desktop and mobile only when present',()=>{
 assert.equal((source.match(/r.status === "NÃO EXECUTADO" && r.justification\?\.trim\(\) &&/g)||[]).length,2);
 assert.equal((source.match(/truncate text-\[10px\] leading-3 text-muted-foreground" title=\{r.justification\}/g)||[]).length,2);
 assert.match(source,/<StatusPill status=\{r.status\} \/>\s*\{r.status === "NÃO EXECUTADO"/);
});
test('status column has matched bounded widths; single-line reason preserves two-line total and full hover text',()=>{
 assert.match(source,/<th className="w-64 min-w-64 max-w-64 px-2 py-2 text-left font-semibold">Status/);
 assert.match(source,/<td className="w-64 min-w-64 max-w-64 px-2 py-2 align-top">\s*<StatusPill/);
 assert.match(source,/mt-1 w-60 truncate text-\[10px\]/);
 assert.match(source,/mt-1 w-60 max-w-full truncate text-\[10px\]/);
 assert.ok(source.includes('r.status === "CANCELADA" && r.justification'));
});
