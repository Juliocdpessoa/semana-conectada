import {createServerFn} from '@tanstack/react-start';
import {getRequest} from '@tanstack/react-start/server';
import {z} from 'zod';
import {requireSupabaseAuth} from './password-auth';
import {readAllPages} from './read-query-policy';
import {immediateOrderCatalogueWithReferences} from './immediate-reference';

/** Registered orders only. Never read SAP or derive counts from task statuses. */
export const getImmediateOrders=createServerFn({method:'POST'})
 .middleware([requireSupabaseAuth])
 .validator((input:unknown)=>z.object({weekId:z.string().uuid()}).strict().parse(input))
 .handler(async({data,context})=>{
  const db=context.supabase as any;
  const signal=AbortSignal.any([getRequest().signal,AbortSignal.timeout(15000)]);
  const week=await db.from('weeks').select('id,worksite_id').eq('id',data.weekId).maybeSingle().abortSignal(signal);
  if(week.error||!week.data)throw new Error('Não foi possível consultar a semana desta obra.');
  const access=await db.rpc('can_access_worksite',{_user_id:context.userId,_worksite_id:week.data.worksite_id}).abortSignal(signal);
  if(access.error||access.data!==true)throw new Error('Sem acesso às imediatas desta obra.');
  const rows=await readAllPages<{id:string;order_number:string|null;description:string}>(async(offset,size)=>{
   if(offset>=20000)throw new Error('Cadastro muito extenso para consultar nesta tela.');
   const result=await db.from('activities').select('id,order_number,description,created_at')
    .eq('week_id',data.weekId).eq('worksite_id',week.data.worksite_id).eq('is_immediate',true)
    .order('created_at').order('id').range(offset,offset+size-1).abortSignal(signal);
   if(result.error)throw new Error('Não foi possível consultar as ordens imediatas.');
   return result.data??[];
  },signal);
  return immediateOrderCatalogueWithReferences(rows);
 });
