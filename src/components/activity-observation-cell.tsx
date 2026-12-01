import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui/popover';

/** Bounded preview; full text remains selectable in a scrollable, keyboard-accessible popover. */
export function ActivityObservationCell({value}:{value:string|null|undefined}) {
  if(!value?.trim())return <span className="text-muted-foreground">—</span>;
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" aria-label="Ler observações completas" className="block w-full min-w-0 rounded px-1 py-0.5 text-left text-xs hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        <span className="line-clamp-2 max-h-10 overflow-hidden break-all leading-5">{value}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-3">
      <h3 className="mb-2 text-sm font-semibold">Observações</h3>
      <div tabIndex={0} aria-label="Texto completo das observações" className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{value}</div>
    </PopoverContent>
  </Popover>;
}
