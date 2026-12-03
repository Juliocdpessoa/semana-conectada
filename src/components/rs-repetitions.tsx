import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { rsTransport } from '@/lib/rs-transport';
import { confirmationRepeatCount, repetitionWeekTotals } from '@/lib/rs-repetition-totals';

type Repeated = {confirmation:string;order_number:string;operation:string;description:string;centers:string;first_week_code:string;first_week_id:string;planned_hh:number;occurrences:{week_id:string;week_code:string;planned:number|null}[]};
export type RsRepetitions = {excluded:boolean;rows:Repeated[];rule:string};
const hh=(n:number|null)=>n===null?'não informado':n.toLocaleString('pt-BR',{maximumFractionDigits:2});
export function RsRepetitionsPanel({weeks,userId,worksiteId,local,version=null,excluded}:{weeks:{id:string;code:string}[];userId:string;worksiteId:string;local:string;version?:number|null;excluded:boolean}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState('');
 const [repeatOrder,setRepeatOrder]=useState<'ascending'|'descending'>('descending');
 const ids=weeks.map(w=>w.id).join('|');
 const query=useQuery({queryKey:['rs-repetitions',userId,worksiteId,ids,local,version],enabled:open,staleTime:60000,refetchOnWindowFocus:false,
  queryFn:async()=>{
   const out:{week:string;weekId:string;data:RsRepetitions}[]=[];
   // Sequential, only while the conference is open; never one request per task.
   for(const week of weeks){
    const result=await rsTransport.rpc('get_weekly_rs_repetitions',{p_week_id:week.id,p_local:local||null,p_version:weeks.length===1?version:null,p_exclude:false});
    if(result.error)throw new Error(result.error.message);
    const data=(result.data as {repetitions:RsRepetitions}).repetitions;
    if(!data)throw new Error('Comparação indisponível.');
    out.push({week:week.code,weekId:week.id,data});
   }
   return out;
  }});
 const rows=(query.data??[]).flatMap(w=>w.data.rows.map(r=>({...r,week:w.week,weekId:w.weekId,repeatCount:confirmationRepeatCount(r.occurrences)})))
  .filter(r=>[r.confirmation,r.order_number,r.operation,r.description,r.centers,r.week].join(' ').toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')))
  .sort((a,b)=>(repeatOrder==='descending'?b.repeatCount-a.repeatCount:a.repeatCount-b.repeatCount)||a.confirmation.localeCompare(b.confirmation,'pt-BR',{numeric:true}));
 const totals=repetitionWeekTotals(weeks,rows);
 return <details className="surface-card p-4" onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary className="cursor-pointer text-sm font-medium">Conferência de confirmações repetidas entre semanas</summary>
  {open&&<div className="mt-4 space-y-3">
   <p className="text-xs text-muted-foreground">Comparação com todas as semanas anteriores da mesma obra, pela data inicial da semana. A primeira programação é preservada, incluindo seus desdobramentos diários. {excluded?'Repetições desconsideradas no cálculo exibido.':'Somente conferência: cálculo normal.'} Nenhum registro ou fechamento é alterado.</p>
   <input aria-label="Buscar confirmação repetida" className="input-base max-w-lg" placeholder="Buscar confirmação, ordem, descrição ou centro…" value={search} onChange={e=>setSearch(e.target.value)}/>
   {query.isPending?<p role="status">Consultando programações anteriores…</p>:query.isError?<div role="alert"><p>Não foi possível comparar todas as semanas. Nenhum resultado parcial é considerado válido.</p><button className="btn-outline mt-2" onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<>
    <p className="text-xs">{rows.length} confirmação(ões) no recorte.</p>
    <div className="overflow-x-auto rounded-md border"><table className="w-full min-w-[1080px] text-xs"><thead className="bg-muted"><tr>{['Semana selecionada','Confirmação','Repetições','Ordem / operação','Descrição da tarefa','Centros','Primeira semana','HH nesta semana','Situação'].map(s=>s==='Repetições'?<th key={s} className="p-3 text-center" aria-sort={repeatOrder}><button type="button" className="inline-flex items-center gap-1 whitespace-nowrap rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={()=>setRepeatOrder(order=>order==='descending'?'ascending':'descending')} title="Semanas repetidas após a primeira programação, até a semana selecionada. Clique para inverter a ordenação.">Repetições <span aria-hidden="true">{repeatOrder==='descending'?'↓':'↑'}</span></button></th>:<th key={s} className="p-3 text-left">{s}</th>)}</tr></thead><tbody>
     {rows.map(r=><tr key={r.week+':'+r.confirmation} className="border-t align-top hover:bg-muted/50"><td className="p-3">{r.week}</td><td className="p-3">{r.confirmation}</td><td className="p-3 text-center font-semibold tabular-nums" title={`${r.repeatCount} repetição(ões) após a primeira programação`}>{r.repeatCount}</td><td className="p-3">{r.order_number} / {r.operation}</td><td className="w-80 min-w-64 p-3"><div className="line-clamp-2" title={r.description}>{r.description||'Descrição não informada na fonte'}</div><details className="mt-2"><summary className="cursor-pointer text-primary">Ver ocorrências</summary><p className="mt-2 whitespace-pre-wrap break-words">{r.description}</p><ul className="mt-2 space-y-1">{r.occurrences.map(o=><li key={o.week_id}>{o.week_code}: {hh(o.planned)} HH{o.week_id===r.first_week_id?' · primeira programação':''}</li>)}</ul></details></td><td className="p-3">{r.centers}</td><td className="p-3">{r.first_week_code}</td><td className="p-3 text-right">{hh(r.planned_hh)}</td><td className="p-3">{excluded?'Desconsiderada no cálculo exibido':'Repetida · mantida no cálculo normal'}</td></tr>)}
     {!rows.length&&<tr><td colSpan={9} className="p-4 text-muted-foreground">Nenhuma confirmação repetida encontrada neste recorte.</td></tr>}
    </tbody><tfoot className="border-t-2 bg-muted font-semibold">
     {totals.map(total=><tr key={total.id}><th scope="row" colSpan={7} className="p-3 text-left">Total das repetidas · {total.code}</th><td className="p-3 text-right tabular-nums">{hh(total.hours)} HH</td><td className="p-3 text-[11px] font-normal text-muted-foreground">Soma das confirmações exibidas; respeita a busca e o local.</td></tr>)}
    </tfoot></table></div>
   </>}
  </div>}
 </details>;
}
