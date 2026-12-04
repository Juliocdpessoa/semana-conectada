import { rsProgramId, rsProgramCenter } from './rs-program-base.ts';
import { parseServiceHours } from './weekly-realization.ts';

export type ConferenceWeek = {id:string;code:string;start_date:string;end_date:string;sap_closure_status:string};
type RecordData = Record<string,any>;
export type ConferenceSource = {
  week: ConferenceWeek; archived:boolean; hasSap:boolean;
  basis:RecordData[]|null; availability:RecordData[];
  activities:{payload:RecordData;evidence?:RecordData|null}[]; sap:RecordData[];
};
export type ConferenceOccurrence = {weekId:string;week:string;planned:number|null;actual:number;hasSap:boolean;archived:boolean;status:string;observation:string};
export type ConferenceRow = {confirmation:string;order:string;operation:string;description:string;centers:string;repeatCount:number;sapWeeks:number;firstSapWeekId:string|null;occurrences:ConferenceOccurrence[];selectedHours:Record<string,number>};
const text=(value:unknown)=>String(value??'').trim();
const distinct=(items:string[])=>[...new Set(items.filter(Boolean))].join(' · ');
export const compareConferenceWeeks=(a:ConferenceWeek,b:ConferenceWeek)=>a.start_date.localeCompare(b.start_date)||a.end_date.localeCompare(b.end_date)||a.id.localeCompare(b.id);
function hours(value:unknown){return parseServiceHours(text(value).replace(/\s*h(oras?)?$/i,''));}
function numericHours(value:unknown):number|null{
  if(value===null||value===undefined||value==='')return null;
  const n=Number(value);
  if(!Number.isFinite(n)||n<0)throw new Error('Fonte com HH inválido. Conferência indisponível.');
  return n;
}
function identifier(a:RecordData){return rsProgramId(a.planning_data?.['Confirmação']??a.planning_data?.Confirmacao);}
function program(source:ConferenceSource){
  if(source.basis!==null){
    const byCenter=new Map<string,Set<string>>(),byConfirmation=new Map<string,typeof source.activities>();
    for(const a of source.availability){const key=rsProgramCenter(text(a.center));const values=byCenter.get(key)??new Set<string>();if(text(a.local))values.add(text(a.local).toUpperCase());byCenter.set(key,values);}
    for(const a of source.activities){const key=identifier(a.payload);const values=byConfirmation.get(key)??[];values.push(a);byConfirmation.set(key,values);}
    return source.basis.map(r=>{
      const center=rsProgramCenter(text(r.center));
      const available=[...(byCenter.get(center)??[])];
      const tasks=byConfirmation.get(rsProgramId(r.confirmation))??[];
      const locations=[...new Set(tasks.map(a=>text(a.payload.planning_data?.Local).toUpperCase()).filter(l=>['IARI','ROTINA'].includes(l)))];
      const local=center==='SERVIARI'?'IARI':available.length===1?available[0]:locations.length===1?locations[0]:'SEM LOCAL';
      return {confirmation:rsProgramId(r.confirmation),planned:numericHours(r.work),local,center,order:text(r.order_number),operation:text(r.operation),description:text(r.source_data?.['TxtDesc.Oper.']??r.source_data?.['Descrição'])||distinct(tasks.map(t=>text(t.payload.description)))};
    });
  }
  return source.activities.map(a=>{
    if(source.archived&&!a.evidence)throw new Error('Arquivo sem evidência suficiente para comparar confirmações.');
    const p=a.payload.planning_data??{},e=a.evidence;
    const center=rsProgramCenter(text(e?.center??p.CenTrab));
    return {confirmation:rsProgramId(e?.confirmation??identifier(a.payload)),planned:e?numericHours(e.planned_hh):hours(p.Trab??p.TRAB??p.trab),local:center==='SERVIARI'?'IARI':text(e?.local??p.Local).toUpperCase(),center,order:text(e?.order_number??a.payload.order_number),operation:text(e?.operation??p.Op),description:text(e?.description??a.payload.description)};
  });
}

// Conference only: never calculates RS or mutates any source. One distinct
// occurrence per confirmation/week, regardless of daily task/SAP splits.
export function buildRsConference(sources:ConferenceSource[],selectedIds:string[],local:string|null):ConferenceRow[]{
  const selected=new Set(selectedIds);
  const ordered=[...sources].sort((a,b)=>compareConferenceWeeks(a.week,b.week));
  const groups=new Map<string,{meta:ReturnType<typeof program>;occurrences:ConferenceOccurrence[];selectedHours:Record<string,number>}>();
  const candidates=new Set<string>();
  for(const source of ordered){
    const plans=program(source),perConfirmation=new Map<string,typeof plans>();
    for(const p of plans){if(!p.confirmation)continue;const g=perConfirmation.get(p.confirmation)??[];g.push(p);perConfirmation.set(p.confirmation,g);}
    const actuals=new Map<string,number>();
    for(const s of source.sap){if(s.has_confirmation!==true||!(Number(s.actual_work)>0))continue;const key=rsProgramId(s.confirmation);actuals.set(key,(actuals.get(key)??0)+Number(s.actual_work));}
    const tasks=new Map<string,typeof source.activities>();
    for(const a of source.activities){const key=identifier(a.payload);const g=tasks.get(key)??[];g.push(a);tasks.set(key,g);}
    for(const [key,rows] of perConfirmation){
      const chosen=rows.filter(p=>!local||p.local===local);
      if(selected.has(source.week.id)&&chosen.length)candidates.add(key);
      const group=groups.get(key)??{meta:[],occurrences:[],selectedHours:{}};
      const records=(tasks.get(key)??[]).sort((a,b)=>text(a.payload.scheduled_date).localeCompare(text(b.payload.scheduled_date))||text(a.payload.id).localeCompare(text(b.payload.id)));
      const withDate=(a:RecordData,value:unknown)=>`${text(a.scheduled_date)||'Sem data'}: ${text(value)||'Não informado'}`;
      group.occurrences.push({weekId:source.week.id,week:source.week.code,planned:rows.every(r=>r.planned===null)?null:rows.reduce((s,r)=>s+(r.planned??0),0),actual:actuals.get(key)??0,hasSap:source.hasSap,archived:source.archived,
        status:distinct(records.map(a=>withDate(a.payload,a.payload.status)))||'Sem registro operacional',
        observation:distinct(records.map(a=>withDate(a.payload,a.payload.observation)))||'Sem registro operacional'});
      if(selected.has(source.week.id)&&chosen.length){group.meta.push(...chosen);group.selectedHours[source.week.id]=chosen.reduce((s,p)=>s+(p.planned??0),0);}
      groups.set(key,group);
    }
  }
  return [...groups].filter(([key,g])=>candidates.has(key)&&g.occurrences.length>1).map(([confirmation,g])=>({confirmation,order:distinct(g.meta.map(p=>p.order)),operation:distinct(g.meta.map(p=>p.operation)),description:distinct(g.meta.map(p=>p.description)),centers:distinct(g.meta.map(p=>p.center)),repeatCount:g.occurrences.length-1,sapWeeks:g.occurrences.filter(o=>o.actual>0).length,firstSapWeekId:g.occurrences.find(o=>o.actual>0)?.weekId??null,occurrences:g.occurrences,selectedHours:g.selectedHours}));
}
