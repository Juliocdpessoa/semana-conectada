import {useMemo,useState} from 'react';
import {Modal} from './ui-kit';
import type {ImmediateOrder} from '@/lib/immediate-reference';

export function ImmediateOrdersModal({rows,isPending,isError,onRetry,onClose}:{rows:ImmediateOrder[];isPending:boolean;isError:boolean;onRetry:()=>void;onClose:()=>void}){
 const [search,setSearch]=useState('');
 const filtered=useMemo(()=>{const q=search.trim().toLocaleLowerCase('pt-BR');return rows.filter(row=>!q||row.orderNumber.toLowerCase().includes(q)||row.description.toLocaleLowerCase('pt-BR').includes(q));},[rows,search]);
 return <Modal title="Ordens imediatas" description="Ordens únicas cadastradas na semana selecionada para justificar desvios. Esta lista não é uma relação de apropriações SAP." size="lg" onClose={onClose}
  footer={<button type="button" className="btn-primary" onClick={onClose}>Fechar</button>}>
  <input className="input-base mb-3" aria-label="Buscar ordem imediata ou descrição" placeholder="Buscar ordem ou descrição…" value={search} onChange={e=>setSearch(e.target.value)}/>
  {isPending?<p role="status" className="text-sm text-muted-foreground">Carregando ordens imediatas…</p>:isError?<div role="alert" className="text-sm text-destructive">Não foi possível consultar as imediatas. <button type="button" onClick={onRetry} className="btn-ghost">Tentar novamente</button></div>:<>
   <p className="mb-2 text-xs text-muted-foreground">{filtered.length} de {rows.length} ordem(ns) imediata(s).</p>
   <div className="max-h-[58vh] overflow-auto rounded-md border border-border">
    <table className="w-full min-w-[760px] table-fixed text-xs">
     <thead className="sticky top-0 bg-muted text-left text-[10px] uppercase text-muted-foreground"><tr><th className="w-32 px-3 py-2">Ordem</th><th className="px-3 py-2">Descrição</th><th className="w-40 px-3 py-2">Responsável</th><th className="w-36 px-3 py-2">Data de cadastro</th></tr></thead>
     <tbody className="divide-y divide-border/60">{filtered.map(row=><tr key={row.orderNumber} className="row-zebra"><td className="break-all px-3 py-2 align-top font-mono">{row.orderNumber}</td><td className="break-words px-3 py-2 align-top [overflow-wrap:anywhere]">{row.description}</td><td className="break-words px-3 py-2 align-top">{row.createdByName||'Não informado'}</td><td className="px-3 py-2 align-top">{row.createdAt&&Number.isFinite(Date.parse(row.createdAt))?new Date(row.createdAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'Não informada'}</td></tr>)}</tbody>
    </table>
   </div>
   {!filtered.length&&<p className="mt-3 text-sm text-muted-foreground">{rows.length?'Nenhuma ordem corresponde à busca.':'Nenhuma ordem imediata cadastrada nesta semana.'}</p>}
  </>}
 </Modal>;
}
