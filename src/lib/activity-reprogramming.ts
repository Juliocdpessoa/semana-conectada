export type ReprogrammingEntry = {
  previous_date: string | null;
  new_date: string | null;
  reason: string;
  actor_name: string;
  changed_at: string;
};
export type ReprogrammingChange = {
  id: string;
  order: string | null;
  operation?: string;
  description?: string;
  oldDate: string | null;
  newDate: string | null;
};
export type ReprogrammingFilter = "all" | "yes" | "no";
export function reprogrammingFilter(value: unknown): ReprogrammingFilter {
  return value === "yes" || value === "no" ? value : "all";
}
export function reprogrammingReasonValid(value: string) {
  const n = value.trim().length;
  return n >= 10 && n <= 2000;
}
export function requiredReprogrammingChanges(
  current: {
    id: string;
    status: string;
    scheduled_date: string | null;
    order_number: string | null;
    planning_data?: unknown;
    operation?: string | null;
    description?: string;
  }[],
  requested: {
    id: string;
    fields: string[];
    scheduledDate: string | null;
    reprogrammingReason?: string;
  }[],
): ReprogrammingChange[] {
  const requests = new Map(requested.map((row) => [row.id, row]));
  return current.flatMap((row) => {
    const change = requests.get(row.id);
    const planning =
      row.planning_data &&
      typeof row.planning_data === "object" &&
      !Array.isArray(row.planning_data)
        ? (row.planning_data as Record<string, unknown>)
        : {};
    return change?.fields.includes("scheduled_date") &&
      row.status === "EXECUTADO" &&
      row.scheduled_date !== change.scheduledDate &&
      !reprogrammingReasonValid(change.reprogrammingReason ?? "")
      ? [
          {
            id: row.id,
            order: row.order_number,
            operation: String(row.operation ?? planning.Op ?? ""),
            description: row.description,
            oldDate: row.scheduled_date,
            newDate: change.scheduledDate,
          },
        ]
      : [];
  });
}
const date = (v: string | null) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join("/") : "Sem data";
export function reprogrammingExport(entries: ReprogrammingEntry[] | undefined) {
  return (entries ?? [])
    .map(
      (e) =>
        `${date(e.previous_date)} → ${date(e.new_date)} | ${e.reason} | ${e.actor_name} | ${new Date(e.changed_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`,
    )
    .join("\n");
}
/** Excel cells have a hard 32767 character limit; retain overflow in the detail sheet. */
export function reprogrammingExcelCell(text: string) {
  return text.length <= 32767
    ? text
    : text.slice(0, 32000) + "\n[Histórico completo na aba Reprogramações]";
}
