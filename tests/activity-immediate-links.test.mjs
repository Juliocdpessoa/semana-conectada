import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {immediateOrderCatalogueWithReferences,immediateReferenceIndex} from '../src/lib/immediate-reference.ts';
const source=readFileSync(new URL('../src/components/activity-immediate-links.tsx',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const actualRequire=createRequire(import.meta.url),module={exports:{}};
const pass=({children})=>React.createElement(React.Fragment,null,children);
new Function('require','module','exports',compiled)(name=>name==='@/components/ui/popover'?{Popover:pass,PopoverTrigger:pass,PopoverContent:pass}:actualRequire(name),module,module.exports);
const Component=module.exports.ActivityImmediateLinks;
const refs=immediateReferenceIndex(immediateOrderCatalogueWithReferences([
 {id:'old-first',order_number:'2031647610',description:'Primeira operação'},
 {id:'old-linked',order_number:'2031647610',description:'Descrição da imediata realmente vinculada'},
 {id:'other',order_number:'2031647611',description:'Outra imediata'},
]));
const render=extra=>renderToStaticMarkup(React.createElement(Component,{ids:['old-linked'],references:refs,isPending:false,isError:false,onRetry:()=>{},...extra}));
test('linked legacy ID shows its actual order/description, not the grouped first operation',()=>{
 assert.equal(refs.size,3);
 const html=render({});assert.ok(html.includes('2031647610 — Descrição da imediata realmente vinculada'));
 assert.ok(!html.includes('Primeira operação'));
 assert.ok(html.includes('truncate'));assert.ok(html.includes('Ler imediatas vinculadas'));
});
test('no link renders no extra line; multiple links and unavailable references are handled explicitly',()=>{
 assert.equal(render({ids:[]}), '');
 const html=render({ids:['old-linked','other','old-linked']});
 assert.equal((html.match(/<li>/g)||[]).length,2);
 assert.ok(html.includes('2031647611 — Outra imediata'));
 assert.ok(render({ids:['missing']}).includes('Imediata vinculada indisponível nesta semana'));
});
test('loading/failure never invent order details or remove saved links',()=>{
 assert.ok(render({isPending:true}).includes('Carregando imediata vinculada'));
 assert.ok(!render({isError:true}).includes('2031647610'));
 assert.ok(render({isError:true}).includes('Consultar imediata vinculada novamente'));
 assert.doesNotMatch(source,/useQuery|createServerFn|\.rpc\(|fetch\(|\.update\(|\.insert\(/);
});
test('desktop and mobile links follow observations in the same existing visibility gate, sharing one memoized weekly lookup',()=>{
 const ui=readFileSync(new URL('../src/routes/_authenticated/atividades.tsx',import.meta.url),'utf8');
 assert.equal((ui.match(/<ActivityObservationCell value=\{r.observation\}\/><ActivityImmediateLinks/g)||[]).length,2);
 assert.equal((ui.match(/references=\{linkedImmediateReferences\}/g)||[]).length,2);
 assert.match(ui,/useMemo\(\(\)=>immediateReferenceIndex\(immediateOrders.data\?\?\[\]\),\[immediateOrders.data\]\)/);
 assert.match(ui,/\{isPlanning && <td[^>]*>[\s\S]*?<ActivityImmediateLinks/);
});
