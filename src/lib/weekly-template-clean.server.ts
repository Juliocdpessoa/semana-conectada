import JSZip from 'jszip';

/** Native OOXML edit: preserve array formulas, external links, validations and styles. */
export async function cleanWeeklyTemplate(base64:string) {
 const zip=await JSZip.loadAsync(base64,{base64:true});
 const workbook=await zip.file('xl/workbook.xml')!.async('string');
 const rels=await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
 const attribute=(tag:string,key:string)=>new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(tag)?.[1];
 const names=new Map<string,string>();
 for(const sheet of workbook.match(/<sheet\s[^>]*\/?\s*>/g)??[]){
  const name=attribute(sheet,'name'),id=attribute(sheet,'r:id');
  const relation=(rels.match(/<Relationship\s[^>]*\/?\s*>/g)??[]).find(r=>attribute(r,'Id')===id);
  const target=relation&&attribute(relation,'Target');
  if(name&&target)names.set(name,target.startsWith('/')?target.slice(1):'xl/'+target);
 }
 for(const name of ['Acompanhamento','Dados','Programação SAP','ATRE'])if(!names.has(name))throw new Error('Modelo padrão incompleto.');
 for(const name of ['Acompanhamento','Programação SAP']){
  const path=names.get(name)!;
  const xml=await zip.file(path)!.async('string');
  const cleaned=xml.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,(whole,attrs:string,body:string='')=>{
   const address=attribute(attrs,'r');
   if(!address || Number(address.match(/\d+$/)?.[0])<=1)return whole;
   // Formula text/attributes remain byte-for-byte; only stale cached outputs are removed.
   if(/<f(?:\s|>)/.test(body))return `<c${attrs}>${body.replace(/<v(?:\s[^>]*)?>[\s\S]*?<\/v>/g,'')}</c>`;
   return `<c${attrs.replace(/\s+t="[^"]*"/g,'')}>${body.replace(/<v(?:\s[^>]*)?>[\s\S]*?<\/v>|<is(?:\s[^>]*)?>[\s\S]*?<\/is>/g,'')}</c>`;
  });
  zip.file(path,cleaned);
 }
 // Remove unused strings, so original task descriptions are not left hidden in the ZIP.
 const stringsFile=zip.file('xl/sharedStrings.xml');
 if(stringsFile){
  const xml=await stringsFile.async('string'),strings=xml.match(/<si(?:\s[^>]*)?>[\s\S]*?<\/si>/g)??[];
  const used=new Set<number>();let references=0;
  const sheets=new Map<string,string>();
  for(const path of names.values()){
   const sheet=await zip.file(path)!.async('string');sheets.set(path,sheet);
   for(const cell of sheet.match(/<c\b[^>]*>[\s\S]*?<\/c>/g)??[]){
    if(!/\bt="s"/.test(cell))continue;
    const index=/<v>(\d+)<\/v>/.exec(cell)?.[1];if(index!==undefined){used.add(Number(index));references++;}
   }
  }
  const indexes=[...used].sort((a,b)=>a-b),mapping=new Map(indexes.map((old,index)=>[old,index]));
  for(const [path,sheet] of sheets)zip.file(path,sheet.replace(/<c\b[^>]*>[\s\S]*?<\/c>/g,cell=>/\bt="s"/.test(cell)?cell.replace(/<v>(\d+)<\/v>/,(whole,index:string)=>`<v>${mapping.get(Number(index))}</v>`):cell));
  const opening=xml.match(/<sst\b[^>]*>/)?.[0];if(!opening)throw new Error('Tabela de textos inválida.');
  zip.file('xl/sharedStrings.xml',xml.slice(0,xml.indexOf(opening))+opening.replace(/\bcount="\d+"/,`count="${references}"`).replace(/\buniqueCount="\d+"/,`uniqueCount="${indexes.length}"`)+indexes.map(index=>strings[index]).join('')+'</sst>');
 }
 // Excel recalculates the retained formulas when the new inputs are entered.
 const calc='<calcPr calcMode="autoNoTable" fullCalcOnLoad="1" forceFullCalc="1" iterate="1" iterateCount="100" iterateDelta="0.001"/>';
 zip.file('xl/workbook.xml',/<calcPr\b[^>]*\/>/.test(workbook)?workbook.replace(/<calcPr\b[^>]*\/>/,calc):workbook.replace('</workbook>',calc+'</workbook>'));
 return zip.generateAsync({type:'base64',compression:'DEFLATE'});
}
