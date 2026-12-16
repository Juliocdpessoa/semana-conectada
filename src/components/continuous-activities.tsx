import { ContinuousMultiFilter } from "@/components/continuous-multi-filter";
import {useState,useEffect} from "react";
import {ContinuousImports} from "@/components/continuous-import-review";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {Modal,PageHeader,Field} from "@/components/ui-kit";
import {toast} from "sonner";
import type {SessionInfo} from "@/routes/_authenticated/route";
import {continuousKey,type ContinuousConfig} from "@/lib/continuous-activities";
import {createRealtimeFallback} from '@/lib/realtime-fallback';
import {createCoalescedReadRefresh} from '@/lib/coalesced-read-refresh';
import {createRealtimeHealth} from '@/lib/realtime-health';
import {reportRealtimeHealth} from '@/lib/performance-client';
import {createRealtimeDiagnostics} from '@/lib/realtime-diagnostics';
import {AccessLoadError} from '@/lib/access-diagnostics';
import {reportCentralDiagnostic} from '@/lib/access-diagnostics-client';
type Row={id:string;record_key:string;data:Record<string,any>;version:number;updated_by_name:string;updated_at:string;test_dataset?:string|null;source_file_name?:string|null;source_row_number?:number|null;source_data?:Record<string,unknown>|null};
export function ContinuousActivities({session,cfg,importsOnly=false}:{session:SessionInfo;cfg:ContinuousConfig;importsOnly?:boolean}){
 const qc=useQueryClient(),db=supabase as any;
 const canEdit=session.roles.some(r=>r==="admin"||r==="planning");
 const [search,setSearch]=useState(""),[filters,setFilters]=useState<Record<string,string[]>>({}),[from,setFrom]=useState(""),[to,setTo]=useState(""),[page,setPage]=useState(0);
 const [editing,setEditing]=useState<Row|null>(null),[creating,setCreating]=useState(false),[draft,setDraft]=useState<Record<string,any>>({});
 const [history,setHistory]=useState<any[]|null>(null),[busy,setBusy]=useState(false);
 const [fullText,setFullText]=useState<{label:string;text:string}|null>(null);
 const [debouncedSearch,setDebouncedSearch]=useState("");
 useEffect(()=>{const timer=setTimeout(()=>setDebouncedSearch(search),300);return()=>clearTimeout(timer);},[search]);
 const query=useQuery({enabled:!importsOnly,queryKey:["continuous-activities",session.worksiteId,session.userId,debouncedSearch,filters,from,to,page],queryFn:async({signal})=>{
 let q=db.from("continuous_activities").select("*",{count:"exact"}).eq("worksite_id",session.worksiteId);
 if(debouncedSearch.trim())q=q.or(["os","ss","budget","description","requester"].map(k=>"data->>"+k+".ilike.%"+debouncedSearch.replace(/[%_,().]/g,"")+"%").join(","));
 for(const [k,v] of Object.entries(filters))if(v.length)q=q.in("data->>"+k,v);
 if(from)q=q.gte("data->>requested_date",from);if(to)q=q.lte("data->>requested_date",to);
 const {data,error,count}=await q.order("updated_at",{ascending:false}).order("id").range(page*50,page*50+49).abortSignal(signal);if(error)throw error;return {rows:data as Row[],total:count??0};}});
 const options=useQuery({enabled:!importsOnly,queryKey:["continuous-options",session.worksiteId,session.userId,debouncedSearch,filters,from,to],queryFn:async({signal})=>{const {data,error}=await db.rpc("continuous_activity_facets",{p_worksite:session.worksiteId,p_search:debouncedSearch.replace(/[%_,().]/g,""),p_filters:filters,p_from:from||null,p_to:to||null}).abortSignal(signal);if(error)throw error;return data as Record<string,string[]>;}});
 const counts=useQuery({enabled:!importsOnly,queryKey:["continuous-status-counts",session.worksiteId,session.userId,debouncedSearch,filters,from,to],queryFn:async({signal})=>{const {data,error}=await db.rpc("continuous_activity_status_counts",{p_worksite:session.worksiteId,p_search:debouncedSearch.replace(/[%_,().]/g,""),p_filters:filters,p_from:from||null,p_to:to||null}).abortSignal(signal);if(error)throw error;return data as Record<string,number>;}});
 const reload=async()=>{await qc.invalidateQueries({queryKey:["continuous-status-counts"]});await qc.invalidateQueries({queryKey:["continuous-activities"]});await qc.invalidateQueries({queryKey:["continuous-options"]});};
 useEffect(()=>{
  if(importsOnly)return;
  let disposed=false,changedTimer:ReturnType<typeof setTimeout>|undefined;
  const readKeys=['continuous-activities','continuous-options','continuous-status-counts'];
  const canRead=()=>!disposed&&document.visibilityState==='visible'&&navigator.onLine!==false;
  const reconciler=createCoalescedReadRefresh({canRead,
   hasPending:()=>readKeys.some(key=>qc.isFetching({queryKey:[key,session.worksiteId,session.userId],type:'active'})>0),
   read:()=>Promise.all(readKeys.map(key=>qc.refetchQueries({queryKey:[key,session.worksiteId,session.userId],type:'active'},{cancelRefetch:false,throwOnError:true}))),
  });
  const refresh=()=>reconciler.request();
  const fallback=createRealtimeFallback({refresh,reconcileMs:60000,canRefresh:()=>document.visibilityState==='visible'&&navigator.onLine!==false});
  const health=createRealtimeHealth(reportRealtimeHealth);
  const diagnostics=createRealtimeDiagnostics(f=>{if(!disposed)reportCentralDiagnostic(new AccessLoadError('realtime',f.category,1,f.elapsedMs,f.reason,f.closeCode),'/atividades');});
  const channel=db.channel(`continuous-live-${session.worksiteId}`).on('postgres_changes',
   {event:'*',schema:'public',table:'continuous_activities',filter:`worksite_id=eq.${session.worksiteId}`},()=>{
    if(disposed||changedTimer)return;
    changedTimer=setTimeout(()=>{changedTimer=undefined;if(!disposed&&document.visibilityState==='visible'&&navigator.onLine!==false)void refresh().catch(()=>{});},2000);
   }).subscribe((status:string,error:unknown)=>{if(!disposed){fallback.status(status);health.status(status);diagnostics.status(status,error);}});
  const resume=()=>fallback.resume();document.addEventListener('visibilitychange',resume);window.addEventListener('online',resume);
  return()=>{disposed=true;fallback.dispose();reconciler.dispose();if(changedTimer)clearTimeout(changedTimer);document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',resume);void db.removeChannel(channel);};
 },[importsOnly,qc,session.worksiteId,session.userId]);
 async function save(){setBusy(true);try{const normalized={...draft};for(const f of cfg.fields){if(normalized[f.key]==="")normalized[f.key]=null;if(f.type==="number"&&normalized[f.key]!=null)normalized[f.key]=Number(String(normalized[f.key]).replace(",","."));}
 const {error}=await db.rpc("save_continuous_activity",{p_worksite:session.worksiteId,p_key:continuousKey(normalized),p_data:normalized,p_id:editing?.id??null,p_version:editing?.version??0});if(error)throw error;setEditing(null);setCreating(false);await reload();toast.success("Registro salvo com histórico.");}catch(e:any){toast.error(e.message??"Erro ao salvar");}finally{setBusy(false);}}
 const cols=cfg.fields.filter(f=>f.visible);
 const columnWidth=(key:string,type:string)=>key==="description"?400:key==="notes"?340:key==="requester"?190:key==="status"?160:type==="date"?130:type==="number"?150:key==="ss"||key==="os"?110:180;
 const tableWidth=cols.reduce((total,f)=>total+columnWidth(f.key,f.type),210);
 const status=(v:string)=>cfg.statuses.find(s=>s.key===v);
 const display=(key:string,v:any)=>{if(v==null||v==="")return "—";const f=cfg.fields.find(f=>f.key===key);if(f?.type==="number")return Number(v).toLocaleString("pt-BR",{minimumFractionDigits:2});if(f?.type==="date")return String(v).split("-").reverse().join("/");return String(v);};
 if(importsOnly)return <ContinuousImports key={session.worksiteId} worksiteId={session.worksiteId} worksiteName={session.worksiteName} cfg={cfg} canEdit={canEdit} onSaved={reload}/>;
 return <div className="space-y-4 px-4 py-4 sm:px-6 lg:px-8"><PageHeader title={"Atividades · "+session.worksiteName} description="Controle contínuo de solicitações e orçamentos"/>
 <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">{cfg.statuses.map(s=><button key={s.key} type="button" aria-pressed={(filters.status??[]).includes(s.key)} onClick={()=>{setFilters({...filters,status:(filters.status??[]).includes(s.key)?(filters.status??[]).filter(v=>v!==s.key):[s.key]});setPage(0);}} className={"rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted "+((filters.status??[]).includes(s.key)?"ring-2 ring-primary":"")} style={{borderTopColor:s.color,borderTopWidth:3}}><span className="block text-xs text-muted-foreground">{s.label}</span><strong className="text-2xl">{counts.isError?"—":counts.isPending?"…":counts.data?.[s.key]??0}</strong></button>)}</div>
 {counts.isError&&<p role="alert" className="text-xs">Não foi possível carregar os cartões. <button className="underline" onClick={()=>void counts.refetch()}>Tentar novamente</button></p>}
 <div className="flex flex-wrap gap-2">
 <input className="input-base" placeholder="Buscar SS, OS, orçamento ou solicitação" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
 {cfg.fields.filter(f=>f.filter).map(f=><ContinuousMultiFilter key={f.key} label={f.label} loading={options.isFetching} selected={filters[f.key]??[]} options={[...new Set([...(options.data?.[f.key]??[]),...(filters[f.key]??[])])].map(value=>({value,label:f.key==="status"?(cfg.statuses.find(s=>s.key===value)?.label??value):value}))} onChange={values=>{setFilters({...filters,[f.key]:values});setPage(0);}}/>)}
 <label className="text-xs">Solicitação de<input type="date" className="input-base block" value={from} onChange={e=>{setFrom(e.target.value);setPage(0);}}/></label><label className="text-xs">até<input type="date" className="input-base block" value={to} onChange={e=>{setTo(e.target.value);setPage(0);}}/></label>

 <button type="button" className="btn-ghost min-h-10 px-4" onClick={()=>{setFilters({});setSearch("");setDebouncedSearch("");setFrom("");setTo("");setPage(0);}}>Limpar filtros</button>
 <button className="btn-ghost border border-border bg-card shadow-sm min-h-10 px-4" onClick={()=>void reload()}>Atualizar</button>
 {canEdit&&<><button className="btn-primary" onClick={()=>{setDraft({status:cfg.statuses.find(s=>s.active)?.key??""});setCreating(true);}}>Novo registro</button></>}
 </div>
 {options.isError&&<p role="alert" className="text-xs">Não foi possível atualizar as opções dos filtros. <button className="underline" onClick={()=>void options.refetch()}>Tentar novamente</button></p>}
 {query.isPending?<p>Carregando…</p>:query.isError?<p role="alert">Não foi possível carregar os registros. <button onClick={()=>void query.refetch()}>Tentar novamente</button></p>:<>
 <p className="text-xs text-muted-foreground">{query.data.total} registros no recorte</p>
 <div className="max-h-[70vh] overflow-auto rounded border border-border"><table className="w-full table-fixed text-xs" style={{minWidth:tableWidth}}><colgroup>{cols.map(f=><col key={f.key} style={{width:columnWidth(f.key,f.type)}}/>)}<col style={{width:210}}/></colgroup><thead className="sticky top-0 z-10 bg-muted"><tr>{cols.map(f=><th key={f.key} className="whitespace-normal px-3 py-3 text-left">{f.label}</th>)}<th className="p-2">Ações</th></tr></thead><tbody>{query.data.rows.map(r=><tr key={r.id} className="row-zebra border-t border-border align-top">{cols.map(f=><td key={f.key} className={"px-3 py-3 align-top "+(f.type==="number"?"text-right tabular-nums":"text-left")}>{f.key==="status"?<span className="rounded border px-2 py-1 font-medium" style={{color:status(r.data.status)?.color,borderColor:status(r.data.status)?.color}}>{status(r.data.status)?.label??r.data.status}</span>:String(r.data[f.key]??"").length>80?<button type="button" className="block w-full text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-primary" aria-label={"Ver texto completo: "+f.label} onClick={()=>setFullText({label:f.label,text:display(f.key,r.data[f.key])})}><span className="line-clamp-3 whitespace-normal break-words">{display(f.key,r.data[f.key])}</span><span className="mt-1 block text-[10px] font-medium text-primary underline">Ver texto completo</span></button>:<span className={"block "+(f.type==="number"||f.type==="date"?"whitespace-nowrap":"line-clamp-3 whitespace-normal break-words")}>{display(f.key,r.data[f.key])}</span>}</td>)}<td className="p-2"><div className="flex gap-2">{canEdit&&<button className="btn-primary min-h-10 px-4" onClick={()=>{setDraft({...r.data});setEditing(r);}}>Atualizar</button>}<button className="inline-flex min-h-10 items-center justify-center rounded-md border border-yellow-300 bg-yellow-100 px-4 text-xs font-medium text-yellow-900 transition-colors hover:bg-yellow-200 focus-visible:outline-2 focus-visible:outline-yellow-500 dark:border-yellow-700 dark:bg-yellow-950 dark:text-yellow-200 dark:hover:bg-yellow-900" onClick={async()=>{const {data,error}=await db.from("continuous_activity_history").select("*").eq("worksite_id",session.worksiteId).eq("record_id",r.id).order("changed_at",{ascending:false}).limit(100);if(error)toast.error(error.message);else {setHistory(data);}}}>Histórico</button></div></td></tr>)}</tbody></table></div>
 {!query.data.rows.length&&<p>Nenhum registro encontrado.</p>}
 <div className="flex justify-between"><button className="btn-ghost border border-border bg-card shadow-sm min-h-10 px-4" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Anterior</button><span>Página {page+1} de {Math.max(1,Math.ceil(query.data.total/50))}</span><button className="btn-ghost border border-border bg-card shadow-sm min-h-10 px-4" disabled={(page+1)*50>=query.data.total} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>
 </>}
 {(editing||creating)&&<Modal title={editing?"Editar registro":"Novo registro"} size="lg" closeOnBackdropClick={false} onClose={()=>{if(!busy){setEditing(null);setCreating(false);}}}><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{cfg.fields.map(f=><Field key={f.key} label={f.label}><>{f.type==="status"?<select className="input-base w-full" value={draft[f.key]??""} onChange={e=>setDraft({...draft,[f.key]:e.target.value})}>{cfg.statuses.filter(s=>s.active||s.key===draft.status).map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select>:<input className="input-base w-full" type={f.type==="date"?"date":f.type==="number"?"number":"text"} step={f.type==="number"?"0.01":undefined} value={draft[f.key]??""} onChange={e=>setDraft({...draft,[f.key]:e.target.value})}/>}</></Field>)}</div><button className="btn-primary mt-4" disabled={busy} onClick={save}>{busy?"Salvando…":"Salvar"}</button></Modal>}

 {fullText&&<Modal title={fullText.label} size="lg" onClose={()=>setFullText(null)}><p className="whitespace-pre-wrap break-words text-sm">{fullText.text}</p></Modal>}
 {history&&<Modal title="Histórico de alterações" size="lg" onClose={()=>setHistory(null)}><div className="max-h-96 space-y-3 overflow-auto">{history.map(h=><div key={h.id} className="rounded border p-2 text-xs"><p className="font-semibold">{h.actor_name} · {new Date(h.changed_at).toLocaleString("pt-BR")}</p>{cfg.fields.filter(f=>JSON.stringify(h.previous_data?.[f.key])!==JSON.stringify(h.new_data?.[f.key])).map(f=><p key={f.key}>{f.label}: {f.key==="status"?(status(h.previous_data?.status)?.label??"—"):display(f.key,h.previous_data?.[f.key])} → {f.key==="status"?(status(h.new_data?.status)?.label??"—"):display(f.key,h.new_data?.[f.key])}</p>)}</div>)}</div></Modal>}
 </div>;
}
