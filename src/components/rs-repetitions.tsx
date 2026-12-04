import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { rsTransport } from '@/lib/rs-transport';
import { confirmationRepeatCount, repetitionWeekTotals } from '@/lib/rs-repetition-totals';
import { RsRepetitionOperationalDetails } from '@/components/rs-repetition-operational-details';

type Repeated = {confirmation:string;order_number:string;operation:string;description:string;centers:string;first_week_code:string;first_week_id:string;first_sap_week_id:string|null;first_sap_week_code:string|null;sap_week_count:number;eligible_for_exclusion:boolean;planned_hh:number;occurrences:{week_id:string;week_code:string;planned:number|null;actual:number;has_sap_source:boolean}[]};
export type RsRepetitions = {excluded:boolean;rows:Repeated[];rule:string};
const hh=(n:number|null)=>n===null?'não informado':n.toLocaleString('pt-BR',{maximumFractionDigits:2});
function repetitionSituation(row:Repeated,weekId:string,excluded:boolean){
 if(row.sap_week_count===0)return 'Só programada · sem HH positivo no SAP';
 if(row.sap_week_count===1)return 'Apropriada uma vez · mantida';
 if(row.eligible_for_exclusion)return excluded?'Duplicidade SAP · desconsiderada':'Duplicidade SAP · mantida (check desmarcado)';
 return row.first_sap_week_id===weekId?'Primeira apropriação · preservada':'Sem nova apropriação nesta semana · mantida';
}
function RepetitionOccurrences({row:r,version,userId,worksiteId}:{row:Repeated&{weekId:string};version:number|null;userId:string;worksiteId:string}){
 const [open,setOpen]=useState(false);
 return <details className="mt-2" onToggle={event=>{event.stopPropagation();setOpen(event.currentTarget.open);}}>
  <summary className="cursor-pointer text-primary">Ver ocorrências</summary>
  {open&&<><p className="mt-2 whitespace-pre-wrap break-words">{r.description}</p>
   <ul className="mt-2 space-y-3">{r.occurrences.map(o=><li key={o.week_id}>
    <p className="font-medium">{o.week_code}{o.week_id===r.first_sap_week_id?' · primeira apropriação preservada':''}</p>
    <p>Programado: {hh(o.planned)} HH · SAP confirmado: {o.has_sap_source||o.actual>0?`${hh(o.actual)} HH`:'sem carga SAP'}{o.week_id===r.first_week_id?' · primeira programação':''}</p>
    <RsRepetitionOperationalDetails weekId={o.week_id} confirmation={r.confirmation} version={o.week_id===r.weekId?version:null} userId={userId} worksiteId={worksiteId}/>
   </li>)}</ul>
  </>}
 </details>;
}
export function RsRepetitionsPanel({weeks,userId,worksiteId,local,version=null,excluded}:{weeks:{id:string;code:string}[];userId:string;worksiteId:string;local:string;version?:number|null;excluded:boolean}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState('');
 const [repeatOrder,setRepeatOrder]=useState<'ascending'|'descending'>('descending');
 const ids=weeks.map(w=>w.id).join('|');
 const query=useQuery({queryKey:['rs-repetitions',userId,worksiteId,ids,local,version,'sap-v2'],enabled:open,staleTime:60000,refetchOnWindowFocus:false,
  queryFn:async()=>{
   const out:{week:string;weekId:string;data:RsRepetitions}[]=[];
   // Sequential, only while the conference is open; never one request per task.
   for(const week of weeks){
    const result=await rsTransport.rpc('get_weekly_rs_repetitions',{p_week_id:week.id,p_local:local||null,p_version:weeks.length===1?version:null,p_exclude:false});
    if(result.error)throw new Error(result.error.message);
    const data=(result.data as {repetitions:RsRepetitions}).repetitions;
    if(!data || data.rule!=='first-sap-confirmed-week-v2')throw new Error('Comparação SAP indisponível.');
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
   <p className="text-xs text-muted-foreground">Comparação com todas as semanas anteriores da mesma obra. Reprogramar não exclui a confirmação: ela precisa estar programada e com HH positivo confirmado no SAP em mais de uma semana. A primeira semana com apropriação é preservada. {excluded?'Somente duplicidades SAP elegíveis são desconsideradas no cálculo exibido.':'Somente conferência: cálculo normal.'} Status operacional não determina a exclusão. Nenhum registro ou fechamento é alterado.</p>
   <input aria-label="Buscar confirmação repetida" className="input-base max-w-lg" placeholder="Buscar confirmação, ordem, descrição ou centro…" value={search} onChange={e=>setSearch(e.target.value)}/>
   {query.isPending?<p role="status">Consultando programações anteriores…</p>:query.isError?<div role="alert"><p>Não foi possível comparar todas as semanas. Nenhum resultado parcial é considerado válido.</p><button className="btn-outline mt-2" onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<>
    <p className="text-xs">{rows.length} confirmação(ões) no recorte.</p>
    <div className="overflow-x-auto rounded-md border"><table className="w-full min-w-[1280px] text-xs"><thead className="bg-muted"><tr>{['Semana selecionada','Confirmação','Repetições da programação','Semanas com apropriação SAP','Ordem / operação','Descrição da tarefa','Centros','Primeira programação','Primeira apropriação SAP','HH nesta semana','Situação'].map(s=>s==='Repetições da programação'?<th key={s} className="p-3 text-center" aria-sort={repeatOrder}><button type="button" className="inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={()=>setRepeatOrder(order=>order==='descending'?'ascending':'descending')} title="Semanas repetidas após a primeira programação; não significa duplicidade SAP. Clique para inverter a ordenação.">{s} <span aria-hidden="true">{repeatOrder==='descending'?'↓':'↑'}</span></button></th>:<th key={s} className="p-3 text-left">{s}</th>)}</tr></thead><tbody>
     {rows.map(r=><tr key={r.weekId+':'+r.confirmation} className="border-t align-top hover:bg-muted/50">
      <td className="p-3">{r.week}</td><td className="p-3">{r.confirmation}</td>
      <td className="p-3 text-center font-semibold tabular-nums" title={`${r.repeatCount+1} semanas programadas, incluindo a primeira`}>{r.repeatCount}</td>
      <td className="p-3 text-center font-semibold tabular-nums" title={r.occurrences.filter(o=>o.actual>0).map(o=>o.week_code).join(' · ')}>{r.sap_week_count}</td>
      <td className="p-3">{r.order_number} / {r.operation}</td>
      <td className="w-80 min-w-64 p-3"><div className="line-clamp-2" title={r.description}>{r.description||'Descrição não informada na fonte'}</div>
       <RepetitionOccurrences row={r} version={weeks.length===1?version:null} userId={userId} worksiteId={worksiteId}/>
      </td><td className="p-3">{r.centers}</td><td className="p-3">{r.first_week_code}</td><td className="p-3">{r.first_sap_week_code||'Sem apropriação'}</td>
      <td className="p-3 text-right">{hh(r.planned_hh)}</td><td className="p-3">{repetitionSituation(r,r.weekId,excluded)}</td>
     </tr>)}
     {!rows.length&&<tr><td colSpan={11} className="p-4 text-muted-foreground">Nenhuma confirmação repetida encontrada neste recorte.</td></tr>}
    </tbody><tfoot className="border-t-2 bg-muted font-semibold">
     {totals.map(total=><tr key={total.id}><th scope="row" colSpan={9} className="p-3 text-left">Total das repetidas · {total.code}</th><td className="p-3 text-right tabular-nums">{hh(total.hours)} HH</td><td className="p-3 text-[11px] font-normal text-muted-foreground">Soma das confirmações exibidas, inclusive as mantidas. Não multiplica pelas repetições.</td></tr>)}
    </tfoot></table></div>
   </>}
  </div>}
 </details>;
}
