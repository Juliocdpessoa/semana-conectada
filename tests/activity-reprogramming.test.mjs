import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  reprogrammingFilter,
  reprogrammingExport,
  reprogrammingReasonValid,
  requiredReprogrammingChanges,
  reprogrammingExcelCell,
} from "../src/lib/activity-reprogramming.ts";
test("only actual date changes to saved EXECUTADO tasks require a reason, not PT edits or no-ops", () => {
  const current = [
    { id: "1", status: "EXECUTADO", scheduled_date: "2026-12-01", order_number: "123" },
    { id: "2", status: "NÃO EXECUTADO", scheduled_date: "2026-12-01", order_number: "456" },
  ];
  const patch = { id: "1", fields: ["scheduled_date"], scheduledDate: "2026-12-02" };
  assert.equal(requiredReprogrammingChanges(current, [patch]).length, 1);
  assert.equal(
    requiredReprogrammingChanges(current, [{ ...patch, fields: ["pt_number"] }]).length,
    0,
  );
  assert.equal(
    requiredReprogrammingChanges(current, [{ ...patch, scheduledDate: "2026-12-01" }]).length,
    0,
  );
  assert.equal(requiredReprogrammingChanges(current, [{ ...patch, id: "2" }]).length, 0);
  assert.equal(
    requiredReprogrammingChanges(current, [
      { ...patch, reprogrammingReason: "Correção de cadastro" },
    ]).length,
    0,
  );
  assert.equal(
    requiredReprogrammingChanges(current, [{ ...patch, scheduledDate: null }])[0].newDate,
    null,
  );
});
test("Excel overflow is explicit, not silent loss, and short text remains unchanged", () => {
  assert.equal(reprogrammingExcelCell("texto curto"), "texto curto");
  const text = reprogrammingExcelCell("x".repeat(40000));
  assert.ok(text.length < 32767);
  assert.match(text, /Histórico completo na aba Reprogramações/);
});
test("filter defaults and justification boundaries are explicit", () => {
  for (const v of [null, undefined, "unknown", "ALL", false])
    assert.equal(reprogrammingFilter(v), "all");
  assert.equal(reprogrammingFilter("yes"), "yes");
  assert.equal(reprogrammingFilter("no"), "no");
  for (const v of ["", " \n\t ", "curto", "a".repeat(2001)])
    assert.equal(reprogrammingReasonValid(v), false);
  assert.equal(reprogrammingReasonValid("  motivo completo  "), true);
});
test("export preserves multiple reasons, date removals, actor and time without changing input", () => {
  const entries = [
    {
      previous_date: "2026-12-01",
      new_date: "2026-12-02",
      reason: "Correção de data cadastrada",
      actor_name: "Planejador",
      changed_at: "2026-12-01T16:00:00Z",
    },
    {
      previous_date: "2026-12-02",
      new_date: null,
      reason: "Retirar data por erro cadastral",
      actor_name: "Admin",
      changed_at: "2026-12-01T17:00:00Z",
    },
  ];
  const before = JSON.stringify(entries),
    value = reprogrammingExport(entries);
  assert.match(value, /01\/12\/2026 → 02\/12\/2026/);
  assert.match(value, /02\/12\/2026 → Sem data/);
  assert.match(value, /Correção de data cadastrada.*Planejador/);
  assert.match(value, /13:00/);
  assert.equal(value.split("\n").length, 2);
  assert.equal(JSON.stringify(entries), before);
  assert.equal(reprogrammingExport(undefined), "");
});
test("every grid write uses one preflight/confirmation path and no business write retry", () => {
  const page = readFileSync(
    new URL("../src/routes/_authenticated/atividades.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /setReprogrammingChanges\(changes\)/);
  assert.match(page, /reprogrammingReason:reason/);
  assert.match(page, /if\(reason===null\).*return false;/);
  assert.match(page, /await persistPlanningRows\(\[patch\]\)/);
  assert.match(page, /ReprogrammingHistory entries=\{r.reprogramming_history\}/);
  assert.match(page, /row\['Reprogramações'\]=reprogrammingExport/);
  assert.match(page, /readAllPages<ActivityRow>/);
  const sql = readFileSync(
    new URL("../docs/sql/executed-reprogramming-reference.sql", import.meta.url),
    "utf8",
  );
  assert.match(
    sql,
    /OLD.status='EXECUTADO' AND OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date/,
  );
  assert.match(sql, /REVOKE ALL ON public.activity_reprogrammings FROM PUBLIC,anon,authenticated/);
  assert.match(sql, /GRANT SELECT ON public.activity_reprogrammings TO authenticated/);
  assert.match(sql, /pass_reprogramming AND pass_confined AND/);
});
