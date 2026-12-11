import {createServerFn} from '@tanstack/react-start';
import {getRequest} from '@tanstack/react-start/server';
import {z} from 'zod';
import {requireSupabaseAuth} from './password-auth';
import {activityPtProjection,activityPtStatuses,normalizedActivityPt,matchesActivityPtFilters} from './activity-pt-count';
const list=z.array(z.string().max(2000)).max(10000).optional();
const filters=z.object({search:z.string().max(500).optional(),statuses:list,releaseTypes:list,ptColors:list,areas:list,locations:list,workCenters:list,planningGroups:list,gers:list,dates:list,origins:list,sapStatuses:list,sapStatusById:z.record(z.string().uuid(),z.string().max(100)).optional(),confinedSpace:z.enum(['all','yes','no']).optional(),reprogrammedAfterExecution:z.enum(['all','yes','no']).optional()}).strict();
export const getActivityPtCount=createServerFn({method:'POST'}).middleware([requireSupabaseAuth])
 .validator((value:unknown)=>z.object({weekId:z.string().uuid(),filters}).strict().parse(value))
 .handler(async({data,context})=>{
  const db=context.supabase as any,signal=AbortSignal.any([getRequest().signal,AbortSignal.timeout(20000)]);
  async function read(q:any){const r=await q.abortSignal(signal);if(r.error)throw new Error('Não foi possível contar as PTs com estes filtros.');return r.data;}
  const week=await read(db.from('weeks').select('id,worksite_id').eq('id',data.weekId).maybeSingle());
  if(!week||week.worksite_id!=='52504243-0000-4000-8000-000000000001')throw new Error('Sem acesso às PTs desta obra.');
  const [canAccess,canViewSap]=await Promise.all([
   read(db.rpc('can_access_worksite',{_user_id:context.userId,_worksite_id:week.worksite_id})),
   data.filters.sapStatuses?.length ? read(db.rpc('can_view_activity_sap',{_user_id:context.userId})) : Promise.resolve(false),
  ]);
  if(!canAccess)throw new Error('Sem acesso às PTs desta obra.');
  const reprogrammed=new Set<string>();
  if(['yes','no'].includes(data.filters.reprogrammedAfterExecution??'')){
   for(let offset=0;;offset+=1000){const page=await read(db.from('activity_reprogrammings').select('id,activity_id').eq('week_id',week.id).eq('worksite_id',week.worksite_id).order('id').range(offset,offset+999));page.forEach((r:any)=>reprogrammed.add(r.activity_id));if(page.length<1000)break;if(offset>=99000)throw new Error('Histórico muito extenso para conferir as PTs.');}
  }
  const projection=activityPtProjection(data.filters),statuses=activityPtStatuses(data.filters.statuses);
  const unique=new Set<string>();
  for(let offset=0;;offset+=1000){
   // Caller JWT/RLS and stable paging remain unchanged. Safe exact predicates
   // reduce rows before transfer; the shared matcher still checks every filter.
   let query=db.from('activities').select(projection).eq('week_id',week.id).eq('worksite_id',week.worksite_id).not('pt_number','is',null);
   if(data.filters.dates?.length)query=query.in('scheduled_date',data.filters.dates);
   if(statuses.length)query=query.in('status',statuses);
   if(data.filters.releaseTypes?.length&&!data.filters.releaseTypes.includes('__EMPTY__'))query=query.in('release_type',data.filters.releaseTypes);
   const page=await read(query.order('id').range(offset,offset+999));
   for(const row of page){
    if(!matchesActivityPtFilters(row,data.filters,reprogrammed,canViewSap===true))continue;
    const pt=normalizedActivityPt(row.pt_number);if(pt)unique.add(pt);
   }
   if(page.length<1000)break;if(offset>=99000)throw new Error('Programação muito extensa para conferir as PTs.');
  }
  return {count:unique.size};
 });
