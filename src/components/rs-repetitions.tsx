import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loadRsRepetitionConference } from '@/lib/rs-conference.functions';
import type { ConferenceRow, ConferenceOccurrence } from '@/lib/rs-conference-data';
import { isRepeatedSapOccurrence } from '@/lib/rs-conference-highlight';

export type RsRepetitions = {excluded:boolean;rule:string;rows:{confirmation:string;planned_hh:number;occurrences:{week_id:string;week_code:string;planned:number|null;actual:number;has_sap_source:boolean}[]}[]};
const hh=(n:number|null)=>n===null?'Não informado':n.toLocaleString('pt-BR',{maximumFractionDigits:2});
function situation(row:ConferenceRow,o:ConferenceOccurrence,excluded:boolean){
 if(!o.hasSap&&o.actual===0)return 'Sem carga SAP';
 if(o.actual<=0)return 'Sem HH positivo no SAP';
 if(row.sapWeeks<2)return 'Apropriada uma vez · mantida';
 if(row.firstSapWeekId===o.weekId)return 'Primeira apropriação · preservada';
 if(!Object.hasOwn(row.selectedHours,o.weekId))return 'Repetição com SAP · semana de referência';
 return excluded?'Duplicidade SAP · desconsiderada':'Duplicidade SAP · mantida (check desmarcado)';
}
const PAGE_SIZE=20;
export function RsRepetitionsPanel({weeks,userId,worksiteId,local,version=null,excluded}:{weeks:{id:string;code:string}[];userId:string;worksiteId:string;local:string;version?:number|null;excluded:boolean}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState(''),[page,setPage]=useState(0);
 const [repeatOrder,setRepeatOrder]=useState<'ascending'|'descending'>('descending');
 const ids=weeks.map(w=>w.id).sort().join('|');
 useEffect(()=>setPage(0),[ids,local,version,search,repeatOrder]);
 const query=useQuery({queryKey:['rs-conference-flat',userId,worksiteId,ids,local,version],enabled:open&&weeks.length>0,staleTime:120000,refetchOnWindowFocus:false,retry:false,
  queryFn:({signal})=>loadRsRepetitionConference({data:{worksiteId,weekIds:ids.split('|'),local:local==='IARI'||local==='ROTINA'?local:null,version},signal})});
 const rows=useMemo(()=>{
  const term=search.trim().toLocaleLowerCase('pt-BR');
  return (query.data?.rows??[]).filter(r=>[r.confirmation,r.order,r.operation,r.description,r.centers,...r.occurrences.flatMap(o=>[o.week,o.status,o.observation])].join(' ').toLocaleLowerCase('pt-BR').includes(term))
   .sort((a,b)=>(repeatOrder==='descending'?b.repeatCount-a.repeatCount:a.repeatCount-b.repeatCount)||a.confirmation.localeCompare(b.confirmation,'pt-BR',{numeric:true}));
 },[query.data,search,repeatOrder]);
 const pages=Math.max(1,Math.ceil(rows.length/PAGE_SIZE)),currentPage=Math.min(page,pages-1);
 const displayed=rows.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE);
 const totals=weeks.map(w=>({...w,hours:rows.reduce((sum,r)=>sum+(r.selectedHours[w.id]??0),0)}));
 return <details className="surface-card min-w-0 p-4" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary className="cursor-pointer text-sm font-medium">Conferência de confirmações repetidas entre semanas</summary>
  {open&&<div className="mt-4 space-y-3">
  <p className="text-xs text-muted-foreground">Uma linha por confirmação e semana, sem expandir. Status e observações são evidência operacional; só HH SAP positivo em mais de uma semana programada caracteriza duplicidade. A primeira apropriação é preservada. Nenhum fechamento é alterado.</p>
  <div className="flex flex-wrap items-center gap-3">
   <input aria-label="Buscar confirmação repetida" className="input-base max-w-lg" placeholder="Buscar confirmação, ordem, descrição, centro, semana ou status…" value={search} onChange={e=>setSearch(e.target.value)}/>
   <button type="button" className="btn-outline" disabled={query.isFetching} onClick={()=>void query.refetch()}>Atualizar conferência</button>
  </div>
  {query.isPending?<p role="status" className="text-xs">Carregando conferência…</p>:query.isError?<div role="alert" className="text-xs"><p>{query.error instanceof Error?query.error.message:'Não foi possível consultar a conferência.'} Nenhum resultado parcial foi exibido.</p><button type="button" className="btn-outline mt-2" onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<>
   <p className="text-xs text-muted-foreground">{rows.length} confirmações repetidas · {rows.reduce((s,r)=>s+r.occurrences.length,0)} ocorrências semanais · comparação até {query.data.throughWeek}. Vermelho claro indica apropriação SAP em mais de uma semana, inclusive a primeira, que permanece preservada no cálculo. {query.isFetching?'Atualizando…':''}</p>
   <div className="max-h-[680px] overflow-auto rounded-md border">
    <table className="w-full min-w-[1740px] text-xs">
     <thead className="sticky top-0 z-10 bg-muted"><tr>
      {['Confirmação','Ordem / operação','Descrição da tarefa','Repetições','Semana','HH programado','HH SAP','Status operacional','Observação','Situação'].map(label=><th key={label} className="p-3 text-left" aria-sort={label==='Repetições'?repeatOrder:undefined}>{label==='Repetições'?<button type="button" className="inline-flex items-center gap-1" onClick={()=>setRepeatOrder(v=>v==='descending'?'ascending':'descending')} title="Programações após a primeira; não significa duplicidade SAP">Repetições {repeatOrder==='descending'?'↓':'↑'}</button>:label}</th>)}
     </tr></thead>
     <tbody>{displayed.flatMap(row=>row.occurrences.map((o,index)=>{
      const selected=Object.hasOwn(row.selectedHours,o.weekId);
      const repeatedSap=isRepeatedSapOccurrence(row.sapWeeks,o.actual);
      return <tr key={row.confirmation+':'+o.weekId} className={`border-t align-top ${repeatedSap?'bg-red-50 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/50':'hover:bg-muted/60'}`}>
       {index===0&&<><td rowSpan={row.occurrences.length} className="p-3 font-medium">{row.confirmation}<span className="mt-1 block text-[11px] text-muted-foreground">{row.sapWeeks} semana(s) com SAP</span></td>
        <td rowSpan={row.occurrences.length} className="p-3">{row.order} / {row.operation}<span className="mt-1 block text-muted-foreground">{row.centers}</span></td>
        <td rowSpan={row.occurrences.length} className="w-80 min-w-64 p-3"><div className="line-clamp-3 break-words" title={row.description}>{row.description||'Descrição não informada'}</div></td>
        <td rowSpan={row.occurrences.length} className="p-3 text-center font-semibold">{row.repeatCount}</td></>}
       <td className="min-w-36 p-3">{o.week}<span className="mt-1 block text-muted-foreground">{selected?'Selecionada · ':''}{o.archived?'Arquivo do fechamento':'Dados atuais'}</span>{repeatedSap&&<span className="mt-1 block font-medium text-red-700 dark:text-red-300">Apropriação repetida</span>}{row.firstSapWeekId===o.weekId&&<span className={`block ${repeatedSap?'text-red-700 dark:text-red-300':'text-muted-foreground'}`}>Primeira apropriação · preservada</span>}</td>
       <td className="p-3 text-right tabular-nums">{hh(selected?row.selectedHours[o.weekId]:o.planned)}</td>
       <td className="p-3 text-right tabular-nums">{o.hasSap||o.actual>0?hh(o.actual):'Sem carga'}</td>
       <td className="min-w-56 max-w-72 p-3"><div className="line-clamp-4 whitespace-pre-wrap break-words" title={o.status}>{o.status}</div></td>
       <td className="min-w-64 max-w-96 p-3"><div className="line-clamp-4 whitespace-pre-wrap break-words" title={o.observation}>{o.observation}</div></td>
       <td className="min-w-48 p-3">{situation(row,o,excluded)}</td>
      </tr>;
     }))}{!rows.length&&<tr><td colSpan={10} className="p-4 text-muted-foreground">Nenhuma confirmação repetida encontrada neste recorte.</td></tr>}</tbody>
    </table>
   </div>
   <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
    <div className="space-y-1">{totals.map(t=><p key={t.id}><strong>Total das repetidas · {t.code}: {hh(t.hours)} HH</strong></p>)}<p className="text-muted-foreground">Soma cada confirmação uma vez na semana selecionada, em todas as páginas da busca. Não multiplica pelas repetições.</p></div>
    <div className="flex items-center gap-2"><button type="button" className="btn-outline" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Anterior</button><span>Página {currentPage+1} de {pages}</span><button type="button" className="btn-outline" disabled={currentPage+1>=pages} onClick={()=>setPage(currentPage+1)}>Próxima</button></div>
   </div>
  </>}
  </div>}
 </details>;
}
