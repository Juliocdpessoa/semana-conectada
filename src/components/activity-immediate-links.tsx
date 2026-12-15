import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui/popover';
import type {LinkedImmediateReference} from '@/lib/immediate-reference';

/** Read-only second line below observations. Uses the shared weekly lookup:
 * no per-activity request, no order-level substitution for historical IDs. */
export function ActivityImmediateLinks({ids,references,isPending,isError,onRetry}:{ids:string[];references:Map<string,LinkedImmediateReference>;isPending:boolean;isError:boolean;onRetry:()=>void}){
 const unique=[...new Set(ids)];
 if(!unique.length)return null;
 if(isPending)return <div className="mt-1 truncate text-[10px] leading-4 text-muted-foreground">Carregando imediata vinculada…</div>;
 if(isError)return <button type="button" className="mt-1 text-left text-[10px] text-destructive underline" onClick={onRetry}>Consultar imediata vinculada novamente</button>;
 const lines=unique.map(id=>{const reference=references.get(id);return reference?`${reference.orderNumber} — ${reference.description}`:'Imediata vinculada indisponível nesta semana';});
 const label=unique.length===1?'Imediata':'Imediatas';
 return <Popover>
  <PopoverTrigger asChild><button type="button" aria-label="Ler imediatas vinculadas" title={`${label}: ${lines.join('; ')}`} className="mt-1 block w-full min-w-0 rounded border-t border-border/60 px-1 pt-1 text-left text-[10px] leading-4 text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
   <span className="block truncate"><span className="font-semibold">{label}: </span>{lines.join('; ')}</span>
  </button></PopoverTrigger>
  <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-3">
   <h3 className="mb-2 text-sm font-semibold">Imediatas vinculadas</h3>
   <ul tabIndex={0} className="max-h-64 space-y-2 overflow-y-auto break-words text-sm [overflow-wrap:anywhere]">{lines.map((line,index)=><li key={unique[index]}>{line}</li>)}</ul>
  </PopoverContent>
 </Popover>;
}
