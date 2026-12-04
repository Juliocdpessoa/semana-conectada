import {createServerFn} from '@tanstack/react-start';
import {getRequest} from '@tanstack/react-start/server';
import {z} from 'zod';
import {requireSupabaseAuth} from './password-auth';
import {buildRsConference,compareConferenceWeeks,type ConferenceWeek,type ConferenceSource} from './rs-conference-data';

const input=z.object({worksiteId:z.string().uuid(),weekIds:z.array(z.string().uuid()).min(1).max(600),local:z.enum(['IARI','ROTINA']).nullable(),version:z.number().int().nonnegative().nullable()}).strict();

// Only fixed RLS reads using the caller's JWT. No admin client, SQL proxy,
// database migration or full RS report execution is needed for this table.
export const loadRsRepetitionConference=createServerFn({method:'POST'})
 .middleware([requireSupabaseAuth]).validator((value:unknown)=>input.parse(value))
 .handler(async({data,context})=>{
  const db=context.supabase as any;
  const signal=AbortSignal.any([AbortSignal.timeout(45000),getRequest().signal]);
  const check=async(query:any)=>{const r=await query.abortSignal(signal);if(r.error)throw new Error('Não foi possível consultar todas as fontes da conferência. Tente novamente.');return r.data;};
  if(!await check(db.rpc('can_access_sap',{_user_id:context.userId})))throw new Error('Sem acesso à conferência SAP.');
  if(!await check(db.rpc('can_access_worksite',{_user_id:context.userId,_worksite_id:data.worksiteId})))throw new Error('Sem acesso a esta obra.');
  const weeks:ConferenceWeek[]=await check(db.from('weeks').select('id,code,start_date,end_date,sap_closure_status').eq('worksite_id',data.worksiteId).order('start_date').order('end_date').order('id').limit(601));
  if(weeks.length>600)throw new Error('O histórico ultrapassou o limite de consulta. Refine a seleção.');
  const selected=weeks.filter(w=>data.weekIds.includes(w.id));
  if(selected.length!==new Set(data.weekIds).size)throw new Error('Há semana indisponível nesta obra.');
  if(data.version!==null&&selected.length!==1)throw new Error('Selecione uma semana para consultar uma versão arquivada.');
  const latest=[...selected].sort(compareConferenceWeeks).at(-1)!;
  const history=weeks.filter(w=>compareConferenceWeeks(w,latest)<=0);
  // Every range is read to completion; never silently truncate at PostgREST's
  // row limit. Stop visibly on exceptional volume rather than return partials.
  let readCount=0;
  function countEmbedded(basis:any[]|null,availability:any[]){readCount+=(basis?.length??0)+availability.length;if(readCount>250000)throw new Error('Histórico muito grande para consultar de uma vez. Nenhum resultado parcial foi exibido.');}
  async function all(makeQuery:()=>any){const out:any[]=[];for(let offset=0;;offset+=1000){const page=await check(makeQuery().range(offset,offset+999));readCount+=page.length;if(readCount>250000)throw new Error('Histórico muito grande para consultar de uma vez. Nenhum resultado parcial foi exibido.');out.push(...page);if(page.length<1000)return out;}}
  async function source(week:ConferenceWeek):Promise<ConferenceSource>{
   let closure:any=null;
   const version=selected.length===1&&selected[0].id===week.id?data.version:null;
   if(version!==null||week.sap_closure_status==='closed'){
    let q=db.from('weekly_rs_closures').select('id,version').eq('week_id',week.id).eq('worksite_id',data.worksiteId);
    if(version!==null)q=q.eq('version',version);
    closure=(await check(q.order('version',{ascending:false}).limit(1)))[0];
    if(!closure)throw new Error('Há semana fechada sem arquivo preservado. Conferência indisponível.');
   }
   if(closure){
    const [items,scopes]=await Promise.all([
     all(()=>db.from('weekly_rs_closure_items').select('id,kind,payload,evidence').eq('closure_id',closure.id).in('kind',['activity','program_basis','sap','sap_import']).order('id')),
     check(db.from('weekly_rs_closure_scopes').select('data').eq('closure_id',closure.id).eq('scope','ALL').maybeSingle()),
    ]);
    const basis=items.find(i=>i.kind==='program_basis')?.payload?.rows??null;
    if(basis===null&&scopes?.data?.programBasis?.kind==='official')throw new Error('Arquivo sem base oficial preservada.');
    countEmbedded(basis,scopes?.data?.availability?.rows??[]);
    return {week,archived:true,basis,availability:scopes?.data?.availability?.rows??[],hasSap:items.some(i=>i.kind==='sap_import'),sap:items.filter(i=>i.kind==='sap').map(i=>i.payload),activities:items.filter(i=>i.kind==='activity'&&!i.payload.is_immediate).map(i=>({payload:i.payload,evidence:i.evidence}))};
   }
   const [basis,availability,activities,imports]=await Promise.all([
    check(db.from('weekly_rs_program_bases').select('rows').eq('week_id',week.id).eq('worksite_id',data.worksiteId).maybeSingle()),
    check(db.from('weekly_rs_availability').select('rows').eq('week_id',week.id).eq('worksite_id',data.worksiteId).maybeSingle()),
    all(()=>db.from('activities').select('id,scheduled_date,status,observation,description,order_number,planning_data').eq('week_id',week.id).eq('worksite_id',data.worksiteId).eq('is_immediate',false).order('id')),
    // Inner join skips empty/incomplete loads, exactly as the calculation does.
    check(db.from('sap_confirmation_imports').select('id,sap_confirmation_rows!inner(id)').eq('week_id',week.id).eq('worksite_id',data.worksiteId).order('imported_at',{ascending:false}).order('id',{ascending:false}).limit(1).limit(1,{referencedTable:'sap_confirmation_rows'})),
   ]);
   const importId=imports[0]?.id;
   countEmbedded(basis?.rows??null,availability?.rows??[]);
   const sap=importId?await all(()=>db.from('sap_confirmation_rows').select('id,confirmation,actual_work,has_confirmation').eq('import_id',importId).eq('week_id',week.id).eq('worksite_id',data.worksiteId).eq('has_confirmation',true).gt('actual_work',0).order('id')):[];
   return {week,archived:false,basis:basis?.rows??null,availability:availability?.rows??[],hasSap:!!importId,activities:activities.map(payload=>({payload})),sap};
  }
  const sources:ConferenceSource[]=new Array(history.length);
  let next=0;
  // Two weeks at a time, not an unbounded burst or one call per confirmation.
  await Promise.all(Array.from({length:Math.min(2,history.length)},async()=>{while(next<history.length){const index=next++;sources[index]=await source(history[index]);}}));
  const rows=buildRsConference(sources,data.weekIds,data.local);
  if(JSON.stringify(rows).length>6_000_000)throw new Error('Resultado muito extenso. Consulte menos semanas para exibir a conferência completa.');
  return {rows,throughWeek:latest.code};
 });
