import { useState } from "react";
import { History } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  reprogrammingExport,
  reprogrammingReasonValid,
  type ReprogrammingEntry,
  type ReprogrammingChange,
} from "@/lib/activity-reprogramming";

export function ReprogrammingHistory({ entries }: { entries?: ReprogrammingEntry[] }) {
  if (!entries?.length) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Consultar reprogramações após execução"
          className="mt-1 inline-flex items-center gap-1 text-xs text-primary underline"
        >
          <History className="h-3.5 w-3.5" />
          Após execução ({entries.length})
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)]">
        <h3 className="mb-2 text-sm font-semibold">Reprogramações após execução</h3>
        <div
          tabIndex={0}
          className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-xs"
        >
          {reprogrammingExport(entries)}
        </div>
      </PopoverContent>
    </Popover>
  );
}
export function ReprogrammingReasonDialog({
  changes,
  onResolve,
}: {
  changes: ReprogrammingChange[];
  onResolve: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState("");
  const date = (value: string | null) =>
    value ? value.split("-").reverse().join("/") : "Sem data";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onResolve(null);
      }}
    >
      <DialogContent
        className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto"
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Reprogramar tarefa já executada</DialogTitle>
          <DialogDescription>
            Confirme por que a data de uma tarefa executada precisa mudar. O status não será
            alterado.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <ul className="max-h-40 space-y-2 overflow-auto text-xs">
            {changes.map((c) => (
              <li key={c.id}>
                Ordem {c.order || "—"} · Op {c.operation || "—"} · {date(c.oldDate)} →{" "}
                {date(c.newDate)}
                {c.description && (
                  <span className="block line-clamp-2 break-words text-muted-foreground">
                    {c.description}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <label className="block text-sm">
            Justificativa obrigatória
            <textarea
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={10}
              maxLength={2000}
              rows={4}
              className="input-base mt-1 w-full"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            De 10 a 2000 caracteres. Em lote, este motivo será registrado separadamente em cada
            tarefa listada. Cancelar não salva nenhuma alteração do lote.
          </p>
        </div>
        <DialogFooter className="gap-2">
          <button type="button" className="btn-ghost" onClick={() => onResolve(null)}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!reprogrammingReasonValid(reason)}
            onClick={() => onResolve(reason.trim())}
          >
            Confirmar alteração
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
