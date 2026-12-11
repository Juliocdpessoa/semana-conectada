import {createServerFn} from '@tanstack/react-start';
import {getRequest} from '@tanstack/react-start/server';
import {z} from 'zod';
import {requireSupabaseAuth} from './password-auth';
import {countActivityPts} from './activity-pt-count';
const list=z.array(z.string().max(2000)).max(10000).optional();
const filters=z.object({search:z.string().max(500).optional(),statuses:list,releaseTypes:list,ptColors:list,areas:list,locations:list,workCenters:list,planningGroups:list,gers:list,dates:list,origins:list,sapStatuses:list,sapStatusById:z.record(z.string().uuid(),z.string().max(100)).optional(),confinedSpace:z.enum(['all','yes','no']).optional(),reprogrammedAfterExecution:z.enum(['all','yes','no']).optional()}).strict();
export const getActivityPtCount=createServerFn({method:'POST'}).middleware([requireSupabaseAuth])
 .validator((value:unknown)=>z.object({weekId:z.string().uuid(),filters}).strict().parse(value))
 .handler(async({data,context})=>{
  const db=context.supabase as any,signal=AbortSignal.any([getRequest().signal,AbortSignal.timeout(20000)]);
  async function read(q:any){const r=await q.abortSignal(signal);if(r.error)throw new Error('Não foi possível contar as PTs com estes filtros.');return r.data;}
  const week=await read(db.from('weeks').select('id,worksite_id').eq('id',data.weekId).maybeSingle());
  if(!week||week.worksite_id!=='52504243-0000-4000-8000-000000000001'||!await read(db.rpc('can_access_worksite',{_user_id:context.userId,_worksite_id:week.worksite_id})))throw new Error('Sem acesso às PTs desta obra.');
  const canViewSap=await read(db.rpc('can_view_activity_sap',{_user_id:context.userId}));
  const reprogrammed=new Set<string>();
  if(['yes','no'].includes(data.filters.reprogrammedAfterExecution??'')){
   for(let offset=0;;offset+=1000){const page=await read(db.from('activity_reprogrammings').select('id,activity_id').eq('week_id',week.id).eq('worksite_id',week.worksite_id).order('id').range(offset,offset+999));page.forEach((r:any)=>reprogrammed.add(r.activity_id));if(page.length<1000)break;if(offset>=99000)throw new Error('Histórico muito extenso para conferir as PTs.');}
  }
  const rows:any[]=[];
  for(let offset=0;;offset+=1000){
   // Fixed read projection, user JWT/RLS, stable paging; no full RS/SAP calculation.
   const page=await read(db.from('activities').select('id,pt_number,status,release_type,pt_color,pbs,area,specialty,scheduled_date,is_immediate,order_number,note_number,description,reported_by_name,planning_data').eq('week_id',week.id).eq('worksite_id',week.worksite_id).order('id').range(offset,offset+999));
   rows.push(...page);if(page.length<1000)break;if(offset>=99000)throw new Error('Programação muito extensa para conferir as PTs.');
  }
  return {count:countActivityPts(rows,data.filters,reprogrammed,canViewSap===true)};
 });
