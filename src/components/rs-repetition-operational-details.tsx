import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {rsTransport} from '@/lib/rs-transport';
type Task={id:string;scheduled_date:string|null;status:string|null;observation:string|null;description:string|null;order_number:string|null;operation:string|null};
export function RsRepetitionOperationalDetails({weekId,confirmation,version,userId,worksiteId}:{weekId:string;confirmation:string;version:number|null;userId:string;worksiteId:string}){
 const [open,setOpen]=useState(false),[offset,setOffset]=useState(0);
 const query=useQuery({queryKey:['rs-repetition-tasks',userId,worksiteId,weekId,confirmation,version,offset],enabled:open,staleTime:60000,refetchOnWindowFocus:false,
  queryFn:async()=>{
   const {data,error}=await rsTransport.rpc('get_rs_repetition_operational_details',{p_week_id:weekId,p_confirmation:confirmation,p_version:version,p_offset:offset,p_limit:50});
   if(error)throw new Error(error.message);
   return data as {total:number;rows:Task[];archived:boolean};
  }});
 return <details className="mt-2 rounded border p-2" onToggle={e=>{e.stopPropagation();setOpen(e.currentTarget.open);}}>
  <summary className="cursor-pointer text-primary">Status operacionais e observações</summary>
  {open&&(query.isPending?<p role="status" className="mt-2">Consultando registros…</p>:query.isError?<div role="alert" className="mt-2">Não foi possível carregar os registros. <button className="btn-ghost" onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<div className="mt-2 space-y-2">
   <p className="text-muted-foreground">{query.data.total} registro(s) · {query.data.archived?'Evidência arquivada no fechamento':'Situação operacional atual'}. Estes status não determinam a exclusão no RS.</p>
   {query.data.rows.map(task=><div key={task.id} className="rounded bg-muted/40 p-2">
    <p>{task.scheduled_date?new Date(task.scheduled_date+'T12:00:00').toLocaleDateString('pt-BR'):'Sem data'} · <strong>{task.status||'Sem status informado'}</strong> · {task.order_number} / {task.operation}</p>
    <p className="mt-1 whitespace-pre-wrap break-words">{task.description}</p>
    <p className="mt-1 whitespace-pre-wrap break-words"><span className="font-medium">Observação: </span>{task.observation||'Não informada'}</p>
   </div>)}
   {!query.data.rows.length&&<p>Não há registro operacional com esta confirmação nesta semana. Isso não significa ausência de apropriação SAP.</p>}
   {query.data.total>50&&<div className="flex items-center gap-2"><button type="button" className="btn-ghost" disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-50))}>Anterior</button><span>{offset+1}–{Math.min(offset+50,query.data.total)} de {query.data.total}</span><button type="button" className="btn-ghost" disabled={offset+50>=query.data.total} onClick={()=>setOffset(n=>n+50)}>Próximos</button></div>}
  </div>)}
 </details>;
}
