import {useRef,useState} from 'react';
import {Download,Upload} from 'lucide-react';
import {toast} from 'sonner';
import {supabase} from '@/integrations/supabase/client';
import {Modal,PageHeader} from '@/components/ui-kit';
import {continuousKey,parseContinuousGrid,type ContinuousConfig} from '@/lib/continuous-activities';
import {reviewContinuousImport,type ImportExisting,type ImportReview,type ImportSource} from '@/lib/continuous-import-review';

type Decision='accept'|'reject';
export function ContinuousImports({worksiteId,worksiteName,cfg,canEdit,onSaved}:{worksiteId:string;worksiteName:string;cfg:ContinuousConfig;canEdit:boolean;onSaved:()=>Promise<void>}){
 const db=supabase as any,input=useRef<HTMLInputElement>(null);
 const [busy,setBusy]=useState(false),[fileName,setFileName]=useState('');
 const [sources,setSources]=useState<ImportSource[]>([]),[review,setReview]=useState<ImportReview[]|null>(null);
 const [decisions,setDecisions]=useState<Record<number,Decision>>({}),[saved,setSaved]=useState<number[]>([]);
 const [failed,setFailed]=useState(false),[search,setSearch]=useState(''),[page,setPage]=useState(0);
 async function current():Promise<ImportExisting[]>{
  const result:ImportExisting[]=[];
  for(let start=0;start<20000;start+=1000){
   const {data,error}=await db.from('continuous_activities').select('id,version,data').eq('worksite_id',worksiteId).order('id').range(start,start+999);
   if(error)throw error;if(!data)throw Error('Não foi possível consultar a base atual.');
   result.push(...data);if(data.length<1000)return result;
  }
  throw Error('Base acima do limite de conferência. Nenhum registro foi salvo.');
 }
 async function prepare(rows:ImportSource[]){const live=await current();setReview(reviewContinuousImport(rows,live,cfg.fields.map(f=>f.key)));setDecisions({});setSaved([]);setFailed(false);setSearch('');setPage(0);}
 async function read(file:File){if(busy)return;setBusy(true);setReview(null);try{
  const XLSX=await import('xlsx'),wb=XLSX.read(await file.arrayBuffer(),{type:'array'});
  const name=wb.SheetNames.find(n=>n.trim().toUpperCase()==='ORÇAMENTOS');if(!name)throw Error('Selecione uma planilha com a aba ORÇAMENTOS.');
  const grid=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name],{header:1,defval:null,raw:true,range:'A1:V20000'});
  const rows=parseContinuousGrid(grid,cfg,n=>{const d=XLSX.SSF.parse_date_code(n);if(!d)throw Error('Data Excel inválida');return [d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-');},{allowDuplicateOrders:true,allowInvalidRows:true});
  if(rows.length>5000)throw Error('Limite de 5.000 registros por arquivo.');
  setSources(rows);setFileName(file.name);await prepare(rows);
 }catch(e:any){toast.error(e.message??'Erro ao conferir arquivo');}finally{setBusy(false);}}
 async function apply(){if(!canEdit||busy||!review||failed)return;setBusy(true);let done=0;try{
  // Read once before applying: no per-row list queries, no silent rebase of approved differences.
  const live=await current(),fresh=reviewContinuousImport(sources,live,cfg.fields.map(f=>f.key));
  for(const item of review){
   const line=item.source.line;if(decisions[line]!=='accept'||saved.includes(line)||!['new','update'].includes(item.kind))continue;
   const now=fresh.find(x=>x.source.line===line)!;
   if(now.kind!==item.kind||now.existing?.id!==item.existing?.id||now.existing?.version!==item.existing?.version)throw Error('A O.S '+item.os+' mudou durante a conferência. Refaça a comparação antes de salvar.');
   const {error}=await db.rpc('save_continuous_activity',{p_worksite:worksiteId,p_key:continuousKey(item.source.data),p_data:item.source.data,p_id:item.existing?.id??null,p_version:item.existing?.version??0});
   if(error)throw error;
   done++;setSaved(previous=>[...previous,line]);
  }
  toast.success(done+' O.S salva(s) com histórico. Rejeitadas e não avaliadas não foram alteradas.');
 }catch(e:any){setFailed(true);toast.error(done+' O.S confirmada(s) nesta tentativa. '+(e.message??'Falha de comunicação')+' Refaça a conferência para verificar o resultado antes de continuar.');}
 finally{setBusy(false);await onSaved();}}
 async function template(){const XLSX=await import('xlsx'),wb=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([cfg.fields.map(f=>f.label)]);
  sheet['!cols']=cfg.fields.map(f=>({wch:['description','notes'].includes(f.key)?50:20}));sheet['!rows']=[{hpt:26}];sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:0,c:cfg.fields.length-1}})};
  XLSX.utils.book_append_sheet(wb,sheet,'ORÇAMENTOS');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Status permitidos'],...cfg.statuses.filter(s=>s.active).map(s=>[s.key+'- '+s.label]),['Referência: número da O.S. Uma única linha por O.S.'],['Cada inclusão/atualização exige aceite individual na prévia.'],['Campos vazios aceitos também substituem o conteúdo atual.'],['O.S ausentes da planilha não são excluídas.']]),'Instruções');XLSX.writeFile(wb,'Modelo-Fiocruz.xlsx');}
 const display=(key:string,value:unknown)=>{if(value==null||value==='')return '— (vazio)';const f=cfg.fields.find(f=>f.key===key);if(f?.type==='status')return cfg.statuses.find(s=>s.key===String(value))?.label??String(value);if(f?.type==='number')return Number(value).toLocaleString('pt-BR',{minimumFractionDigits:2});if(f?.type==='date')return String(value).split('-').reverse().join('/');return String(value);};
 const accepted=review?.filter(r=>decisions[r.source.line]==='accept'&&!saved.includes(r.source.line)&&['new','update'].includes(r.kind)).length??0;
 const filtered=review?.filter(r=>!search.trim()||[r.os,r.source.data.description].some(v=>String(v??'').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))??[];
 const labels={new:'Nova O.S',update:'Atualização',unchanged:'Sem alterações',blocked:'Conferência necessária'};
 return <div className="space-y-4"><PageHeader title={'Importações · '+worksiteName} description="Conferência e atualização por número da O.S"/><div className="inline-flex rounded border bg-card p-1"><button type="button" role="tab" aria-selected="true" className="btn-primary min-h-9 px-4 text-xs">Importações</button></div>
 <div className="rounded border border-border bg-card p-4"><h3 className="font-semibold">Planilha de atividades · Fiocruz</h3><p className="my-3 text-xs text-muted-foreground">Use a aba ORÇAMENTOS. Confira e aceite ou rejeite cada O.S antes de salvar. Nenhum registro é excluído por estar ausente da planilha.</p><div className="flex flex-wrap gap-2"><button className="btn-ghost min-h-10 border border-border bg-card px-4 shadow-sm" disabled={busy} onClick={()=>void template()}><Download className="h-4 w-4"/>Baixar modelo Fiocruz</button>{canEdit?<><button className="btn-primary min-h-10 px-4 text-xs" disabled={busy} onClick={()=>input.current?.click()}><Upload className="h-4 w-4"/>{busy?'Conferindo…':'Importar planilha'}</button><input ref={input} aria-label="Selecionar planilha Fiocruz" className="hidden" type="file" accept=".xlsx,.xls" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void read(file);e.target.value='';}}/></>:<p>Importação disponível para Planejamento e Administração.</p>}</div></div>
 {review&&<Modal title="Conferência por O.S · Fiocruz" size="lg" closeOnBackdropClick={false} onClose={()=>{if(!busy)setReview(null);}}>
 <p className="break-words text-xs">{fileName} · {review.length} linhas</p><div className="my-3 flex flex-wrap gap-2 text-xs">{Object.entries(labels).map(([kind,label])=><span key={kind} className="rounded border px-2 py-1">{label}: {review.filter(r=>r.kind===kind).length}</span>)}</div>
 <p className="text-xs text-muted-foreground">Aceite ou rejeite individualmente. Ao aceitar, todos os campos apresentados serão substituídos, inclusive os vazios. Rejeitadas e não avaliadas permanecem intactas.</p>
 <input aria-label="Buscar O.S na conferência" className="input-base my-3 w-full" placeholder="Buscar O.S ou descrição" value={search} disabled={busy} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
 <div className="space-y-3">{filtered.slice(page*20,page*20+20).map(item=>{const line=item.source.line,editable=['new','update'].includes(item.kind),isSaved=saved.includes(line);return <section key={line} className="rounded border border-border p-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><strong>O.S {item.os||'não informada'} · {labels[item.kind]}</strong><span>Linha {line}</span></div><p className="my-2 whitespace-pre-wrap break-words">{String(item.source.data.description)}</p>{item.reason&&<p role="alert" className="text-destructive">{item.reason}</p>}
 {editable&&<details><summary className="cursor-pointer font-medium">{item.changes.length} campo(s) · ver comparação</summary><div className="mt-2 overflow-x-auto"><table className="w-full table-fixed border-collapse"><thead><tr><th className="w-1/4 p-2 text-left">Campo</th><th className="p-2 text-left">Atual no NEXO</th><th className="p-2 text-left">Planilha</th></tr></thead><tbody>{item.changes.map(key=><tr key={key} className="border-t align-top"><th className="p-2 text-left font-medium">{cfg.fields.find(f=>f.key===key)?.label??key}</th><td className="whitespace-pre-wrap break-words p-2">{display(key,item.existing?.data[key])}</td><td className="whitespace-pre-wrap break-words p-2">{display(key,item.source.data[key])}</td></tr>)}</tbody></table></div></details>}
 {editable&&<div className="mt-3 flex flex-wrap items-center gap-2">{isSaved?<span className="font-medium text-primary">Salva com histórico</span>:<><button type="button" className={decisions[line]==='accept'?'btn-primary':'btn-ghost border border-border'} disabled={busy||failed} aria-pressed={decisions[line]==='accept'} onClick={()=>setDecisions(d=>({...d,[line]:'accept'}))}>Aceitar</button><button type="button" className={'btn-ghost border '+(decisions[line]==='reject'?'border-destructive text-destructive':'border-border')} disabled={busy||failed} aria-pressed={decisions[line]==='reject'} onClick={()=>setDecisions(d=>({...d,[line]:'reject'}))}>Rejeitar</button><span>{decisions[line]==='accept'?'Aceita · aguardando salvar':decisions[line]==='reject'?'Rejeitada':'Ainda não avaliada'}</span></>}</div>}</section>;})}</div>
 {!filtered.length&&<p className="my-3 text-xs">Nenhuma O.S encontrada.</p>}<div className="my-3 flex items-center justify-between gap-2 text-xs"><button className="btn-ghost border" disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Anterior</button><span>Página {page+1} de {Math.max(1,Math.ceil(filtered.length/20))}</span><button className="btn-ghost border" disabled={busy||(page+1)*20>=filtered.length} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>
 {failed&&<p role="alert" className="my-2 text-xs text-destructive">O envio foi interrompido. Refaça a conferência para consultar o que foi salvo e avaliar novamente as diferenças restantes.</p>}
 <div className="flex flex-wrap gap-2">{failed?<button className="btn-primary" disabled={busy} onClick={async()=>{setBusy(true);try{await prepare(sources);}catch(e:any){toast.error(e.message);}finally{setBusy(false);}}}>Refazer conferência</button>:<button className="btn-primary" disabled={busy||!accepted} onClick={()=>void apply()}>{busy?'Salvando…':'Salvar '+accepted+' O.S aceita(s)'}</button>}</div>
 </Modal>}</div>;
}
