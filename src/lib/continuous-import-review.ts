export type ImportSource = {key:string;data:Record<string,unknown>;line:number;issue?:string};
export type ImportExisting = {id:string;version:number;data:Record<string,unknown>};
export type ImportReview = {source:ImportSource;os:string;kind:'new'|'update'|'unchanged'|'blocked';reason?:string;existing?:ImportExisting;changes:string[]};
// Preserve non-numeric identifiers; Excel numeric OS values may lose leading zeroes.
export const orderReference=(value:unknown)=>{const s=String(value??'').trim();return /^\d+$/.test(s)?s.replace(/^0+(?=\d)/,''):s;};
export function reviewContinuousImport(sources:ImportSource[],existing:ImportExisting[],fields:string[]):ImportReview[]{
 const incoming=new Map<string,number>(),current=new Map<string,ImportExisting[]>();
 for(const r of sources){const os=orderReference(r.data.os);incoming.set(os,(incoming.get(os)??0)+1);}
 for(const r of existing){const os=orderReference(r.data.os);current.set(os,[...(current.get(os)??[]),r]);}
 const equal=(a:unknown,b:unknown)=>JSON.stringify(a??null)===JSON.stringify(b??null);
 return sources.map(source=>{
  const os=orderReference(source.data.os),matches=current.get(os)??[];
  const blocked=(reason:string):ImportReview=>({source,os,kind:'blocked',reason,changes:[]});
  if(source.issue)return blocked(source.issue);
  if(!os)return blocked('Número da O.S não informado.');
  if((incoming.get(os)??0)>1)return blocked('O.S repetida na planilha. Consolide em uma única linha.');
  if(matches.length>1)return blocked('Mais de um registro com esta O.S no NEXO. Solicite a conferência do cadastro.');
  if(!matches.length)return {source,os,kind:'new',changes:fields.filter(k=>source.data[k]!=null)};
  const row=matches[0],changes=fields.filter(k=>!equal(row.data[k],source.data[k]));
  return {source,os,kind:changes.length?'update':'unchanged',existing:row,changes};
 });
}
