import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import JSZip from 'jszip';
import XLSX from 'xlsx';
import {WEEKLY_MODEL_BASE64,WEEKLY_MODEL_SHA256,WEEKLY_MODEL_ORIGINAL_SHA256} from '../src/lib/weekly-template-content.server.ts';
import {cleanWeeklyTemplate} from '../src/lib/weekly-template-clean.server.ts';
import {hasWeeklyOperationalInput} from '../src/lib/weekly-template-input.ts';
const sourcePath=process.env.NEXO_ORIGINAL_WEEKLY_TEMPLATE??'C:/Users/jcdp0/Downloads/Padrão programação semanal NEXO.xlsx';
test('download asset is blank, contains the auxiliary V and retains formula columns and support tabs',()=>{
 const bytes=Buffer.from(WEEKLY_MODEL_BASE64,'base64');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),WEEKLY_MODEL_SHA256);
 const book=XLSX.read(bytes,{type:'buffer',cellFormula:true});
 assert.deepEqual(book.SheetNames,['Acompanhamento','Dados','Programação SAP','ATRE']);
 assert.equal(book.Sheets.Acompanhamento.V1.v,'StatUsuárOper.');
 assert.ok(book.Sheets.Acompanhamento.S2.f);assert.ok(book.Sheets.Acompanhamento.T2.f);assert.ok(book.Sheets.Acompanhamento.W2.f);
 for(const name of ['Acompanhamento','Programação SAP'])for(const [address,cell] of Object.entries(book.Sheets[name])){
  if(address.startsWith('!')||Number(address.match(/\d+$/)?.[0])===1||cell.f)continue;
  assert.ok(cell.v===undefined||cell.v===null||cell.v==='','stale input '+name+'!'+address);
 }
 assert.ok(XLSX.utils.sheet_to_json(book.Sheets.ATRE).length>0);
});
test('clean copy reconciles to original formulas, support tables, styles and native parts',{skip:!existsSync(sourcePath)},async()=>{
 const bytes=readFileSync(sourcePath);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),WEEKLY_MODEL_ORIGINAL_SHA256);
 const clean=await cleanWeeklyTemplate(bytes.toString('base64')),before=await JSZip.loadAsync(bytes),after=await JSZip.loadAsync(clean,{base64:true});
 const original=XLSX.read(bytes,{type:'buffer',cellFormula:true}),blank=XLSX.read(clean,{type:'base64',cellFormula:true});
 assert.deepEqual(blank.SheetNames,['Acompanhamento','Dados','Programação SAP','ATRE']);
 assert.equal(blank.Sheets.Acompanhamento.V1.v,'StatUsuárOper.');
 for(const name of ['Acompanhamento','Programação SAP']){
  const source=original.Sheets[name],dest=blank.Sheets[name];let formulas=0;
  for(const [address,cell] of Object.entries(source)){
   if(address.startsWith('!'))continue;
   const row=Number(address.match(/\d+$/)?.[0]);
   if(row===1)assert.equal(dest[address]?.v,cell.v);
   else if(cell.f){assert.equal(dest[address]?.f,cell.f);assert.equal(dest[address]?.F,cell.F);formulas++;}
   else assert.ok(dest[address]?.v===undefined||dest[address]?.v===null||dest[address]?.v==='','stale input '+name+'!'+address);
  }
  if(name==='Acompanhamento')assert.ok(formulas>1000);
 }
 for(const name of ['Dados','ATRE'])assert.deepEqual(XLSX.utils.sheet_to_json(blank.Sheets[name],{header:1,defval:null,raw:true}),XLSX.utils.sheet_to_json(original.Sheets[name],{header:1,defval:null,raw:true}));
 for(const path of Object.keys(before.files)){
  if(before.files[path].dir || /^xl\/(worksheets\/sheet\d+\.xml|workbook\.xml|sharedStrings\.xml)$/.test(path))continue;
  assert.deepEqual(await after.file(path).async('uint8array'),await before.file(path).async('uint8array'),'changed native part '+path);
 }
 // No former task description may remain in the shared string table.
 const strings=await after.file('xl/sharedStrings.xml').async('string');
 assert.ok(!strings.includes(String(original.Sheets.Acompanhamento.N2.v)));
});
test('formula-only rows do not become tasks and the auxiliary column does not shift semantic fields',()=>{
 assert.equal(hasWeeklyOperationalInput({'Gerência':'#N/A',Local:'#N/A','Tipo de Liberação':'PT','StatUsuárOper.':'DEL'}),false);
 assert.equal(hasWeeklyOperationalInput({'Confirmação':'123','StatUsuárOper.':'DEL'}),true);
 assert.equal(hasWeeklyOperationalInput({'TxtDesc.Oper.':'Serviço'}),true);
 const source=readFileSync(new URL('../src/components/operational-imports.tsx',import.meta.url),'utf8');
 assert.match(source,/if\(!hasWeeklyOperationalInput\(obj\)\)continue/);
 const server=readFileSync(new URL('../src/lib/week-import.functions.ts',import.meta.url),'utf8');
 const download=server.slice(server.indexOf('export const downloadWeeklyProgrammingTemplate'),server.indexOf('export const importWeek'));
 assert.match(download,/middleware\(\[requireSupabaseAuth\]\)/);assert.match(download,/loadPlanningContext/);assert.match(download,/!access.allowed/);
 assert.doesNotMatch(download,/\.insert\(|\.update\(|importWeek\(/);
});
