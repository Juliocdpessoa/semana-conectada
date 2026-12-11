export type PtCountFilters={search?:string;statuses?:string[];releaseTypes?:string[];ptColors?:string[];areas?:string[];locations?:string[];workCenters?:string[];planningGroups?:string[];gers?:string[];dates?:string[];origins?:string[];sapStatuses?:string[];sapStatusById?:Record<string,string>;confinedSpace?:string;reprogrammedAfterExecution?:string};
type Row=Record<string,any>;
/** Fetch only what the active filters inspect; never load the weekly planning
 * payload or long descriptions just to count PTs without those filters. */
export function activityPtProjection(f:PtCountFilters):string{
 const columns=new Set(['id','pt_number']);
 const add=(...names:string[])=>names.forEach(name=>columns.add(name));
 if(f.statuses?.length)add('status');
 if(f.releaseTypes?.length||f.ptColors?.length)add('release_type');
 if(f.ptColors?.length)add('pt_color');
 if(f.confinedSpace==='yes'||f.confinedSpace==='no')add('pbs');
 if(f.dates?.length)add('scheduled_date');
 if(f.origins?.length)add('is_immediate');
 if(f.areas?.length)add('area','planning_data');
 if(f.locations?.length||f.workCenters?.length||f.planningGroups?.length||f.gers?.length)add('planning_data');
 if(f.search?.trim())add('order_number','note_number','description','area','specialty','reported_by_name','planning_data');
 return [...columns].join(',');
}
export function activityPtStatuses(values:string[]|undefined):string[]{
 return [...new Set((values??[]).flatMap(s=>s==='__PENDING_REPORT__'
  ?['Sem apontamento','AGUARDANDO PRÉ-EMISSÃO DE PT','PT EM ASSINATURA','PT ENVIADA P/ CAMPO']: [s]))];
}
const text=(v:unknown)=>String(v??'');
const trimmed=(v:unknown)=>text(v).trim();
const upper=(v:unknown)=>trimmed(v).toUpperCase();
const first=(...values:unknown[])=>values.map(trimmed).find(Boolean)||'';
export function normalizedActivityPt(value:unknown):string|null{
 const pt=upper(value).replace(/\(\s*\*\s*\)/g,'').replace(/\s*-\s*AR\s*$/,'').replace(/[.\s]/g,'');
 return /^\d+$/.test(pt)?pt:null;
}
function sqlContains(value:string,term:string){
 if(!/[%_\\]/.test(term))return value.includes(term);
 // LIKE wildcards without a backtracking regular expression. Literal regex
 // punctuation remains literal; backslash escapes % and _ just as in SQL.
 const tokens:({kind:'many'|'one'}|{kind:'literal';value:string})[]=[{kind:'many'}];
 const chars=Array.from(term);
 for(let i=0;i<chars.length;i++){
  if(chars[i]==='\\'){if(i+1>=chars.length)return false;tokens.push({kind:'literal',value:chars[++i]});}
  else tokens.push(chars[i]==='%'?{kind:'many'}:chars[i]==='_'?{kind:'one'}:{kind:'literal',value:chars[i]});
 }
 tokens.push({kind:'many'});
 const input=Array.from(value);let i=0,j=0,star=-1,matched=0;
 while(i<input.length){const token=tokens[j];if(token&&(token.kind==='one'||token.kind==='literal'&&token.value===input[i])){i++;j++;}else if(token?.kind==='many'){star=j++;matched=i;}else if(star>=0){j=star+1;i=++matched;}else return false;}
 while(tokens[j]?.kind==='many')j++;
 return j===tokens.length;
}
/** Mirrors get_activities_page's filtered CTE, not the page or facet subsets. */
export function matchesActivityPtFilters(a:Row,f:PtCountFilters,reprogrammed:Set<string>,canViewSap:boolean){
 const p=a.planning_data??{};
 const area=[p['Gerência'],a.area].find(v=>trimmed(v)!==''&&!/^[0-9 .,]+$/.test(text(v)))??'';
 const location=trimmed(p['Localização']);
 const center=first(p.CenTrab,p.CENTRO_DE_TRABALHO,p['Centro de trabalho']);
 const group=first(p['Gr pl'],p['GR PL'],p['Gr Pl']);
 const ger=({50:'TE',20:'CRA',40:'HDT',30:'DE',10:'CQG',60:'UT',70:'SMS',4:'OFICINAS',6:'INFRA',LAB:'LAB',PRO:'UTE',MAN:'UTE',SMS:'UTE'} as Record<string,string>)[upper(p['Área op']??p['Área Op']??p['Area Op'])]??'Não mapeado';
 const color=['ATRE','OFICINAS'].includes(a.release_type)?'':a.pt_color??(a.release_type==='PTT'?'white':'');
 const selected=(values:string[]|undefined,value:string,empty=false)=>!values?.length||values.some(v=>(empty&&v==='__EMPTY__'&&!value)||upper(v)===upper(value));
 const exact=(values:string[]|undefined,value:string)=>!values?.length||values.includes(value);
 if(f.reprogrammedAfterExecution==='yes'&&!reprogrammed.has(a.id)||f.reprogrammedAfterExecution==='no'&&reprogrammed.has(a.id))return false;
 const confined=/(^|[^0-9])16([^0-9]|$)/.test(text(a.pbs));
 if(f.confinedSpace==='yes'&&!confined||f.confinedSpace==='no'&&confined)return false;
 if(canViewSap&&!exact(f.sapStatuses,f.sapStatusById?.[a.id]??''))return false;
 const search=(f.search??'').trim().toLowerCase();
 if(search&&! [a.order_number,a.note_number,a.description,a.area,a.specialty,p.Op,p.Subop,a.pt_number,a.reported_by_name].some(v=>sqlContains(text(v).toLowerCase(),search)))return false;
 if(f.statuses?.length&&!f.statuses.some(s=>s===a.status||(s==='__PENDING_REPORT__'&&['Sem apontamento','AGUARDANDO PRÉ-EMISSÃO DE PT','PT EM ASSINATURA','PT ENVIADA P/ CAMPO'].includes(a.status))))return false;
 if(f.releaseTypes?.length&&!f.releaseTypes.some(s=>s===a.release_type||(s==='__EMPTY__'&&a.release_type===null)))return false;
 return exact(f.ptColors,color)&&selected(f.areas,text(area))&&selected(f.locations,location,true)&&selected(f.workCenters,center)&&selected(f.planningGroups,group)&&selected(f.gers,ger)&&exact(f.dates,text(a.scheduled_date))&&exact(f.origins,a.is_immediate?'immediate':'programmed');
}
export function countActivityPts(rows:Row[],filters:PtCountFilters,reprogrammed=new Set<string>(),canViewSap=false){
 const unique=new Set<string>();
 for(const row of rows){if(!matchesActivityPtFilters(row,filters,reprogrammed,canViewSap))continue;const pt=normalizedActivityPt(row.pt_number);if(pt)unique.add(pt);}
 return unique.size;
}
