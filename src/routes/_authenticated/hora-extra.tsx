import { canCompleteOvertimePt } from "@/lib/overtime-pt";
import { overtimeDraftKey, readOvertimeDraft, restoreOvertimeForm, persistOvertimeDraft, removeOvertimeDraft } from "@/lib/overtime-draft-storage";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getVisibleWeeks, searchOvertimeActivities, getWeeklyActivityExportRows } from "@/lib/protected-page-reads.functions";
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Timer,
  CheckCircle2,
  XCircle,
  Clock,
  Utensils,
  ListChecks,
  Search,
  Plus,
  Users,
  Upload,
  Download,
  UserCheck,
  Bus,
  UserX,
  Pencil,
  Trash2,
  Archive,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, Panel, KpiCard, EmptyState, Modal, Field } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { DateRecordCalendar } from "@/components/date-record-calendar";

// Um único calendário mantém a seleção de datas consistente em todas as abas de hora extra.
import type { SessionInfo } from "./route";
import {
  createOvertimeRequest,
  completeOvertimePt,
  decideOvertimeRequest,
  cancelOvertimeRequest,
  updateOvertimeRequest,
  deleteOvertimeRequest,
  upsertEmployees,
  setEmployeeActive,
  deleteEmployee,
  updateEmployee,
  listOvertimeForExport,
  listOvertimeExportPage,
  listOvertimeExportDates,
  WEEKLY_ACTIVITY_EXPORT_COLUMNS,
  EMPLOYEE_TEMPLATE_HEADERS,
  sanitizeEmployeeRow,
  normalizeEmployeeDate,
  formatDate,
  formatOvertimeStatus,
  formatDateTime,
  formatPlanningDate,
  formatReportedDate,
  REGULAR_OVERTIME_EXPORT_HEADERS,
  REGULAR_OVERTIME_EXPORT_WIDTHS,
  LOGISTICS_EXPORT_HEADERS,
  LOGISTICS_EXPORT_WIDTHS,
  TRANSPORT_EXPORT_HEADERS,
  TRANSPORT_EXPORT_WIDTHS,
  mapRegularOvertimeExportRow,
  mapLogisticsExportRow,
  mapTransportExportRow,
  filterEmployees,
  parseEmployeeImportText,
} from "@/lib/overtime.functions";
import type { DisplayOvertimeRow, EmployeeRow, OvertimeRow } from "@/lib/overtime.functions";
import {
  finalizeOperationalArchive,
  listOperationalArchives,
  loadOperationalArchivePage,
  prepareOperationalArchive,
} from "@/lib/operational-archive.functions";
import { collectArchiveDownload } from "@/lib/operational-archive-download";

export const Route = createFileRoute("/_authenticated/hora-extra")({
  beforeLoad: ({ context }) => {
    const s = (context as { session: SessionInfo }).session;
    if (
      !s.roles.some((role) =>
        ["leader", "manager", "admin", "measurement_control", "logistics"].includes(role),
      )
    ) {
      throw redirect({ to: "/atividades" });
    }
  },
  component: OvertimePage,
});

const EMPLOYEE_SELECT =
  "id,badge,employee_id,admission_date,full_name,job_title,address,neighborhood,city,phone,message_contact,transport_line,is_active";

const EXPORT_QUERY_TIMEOUT_MS = 20_000;

async function withExportTimeout<T>(
  operation: Promise<T>,
  timeoutMs = EXPORT_QUERY_TIMEOUT_MS,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("A consulta demorou mais que o esperado. Tente novamente.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function loadEmployees(activeOnly: boolean, worksiteId: string, signal?: AbortSignal) {
  const all: EmployeeRow[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let request = (supabase as any)
      .from("employees")
      .select(EMPLOYEE_SELECT)
      .is("deleted_at", null)
      .eq("worksite_id", worksiteId)
      .order("full_name")
      .order("id")
      .range(from, from + pageSize - 1);
    if (activeOnly) request = request.eq("is_active", true);
    if (signal) request = request.abortSignal(signal);
    const { data, error } = await request;
    if (error) throw error;
    const pageRows = (data ?? []) as EmployeeRow[];
    all.push(...pageRows);
    if (pageRows.length < pageSize) break;
  }
  return all.map(sanitizeEmployeeRow);
}

type Period = { from: string; to: string };
type OvertimeKpis = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  snacks: number;
  transports: number;
};

const EMPTY_OVERTIME_KPIS: OvertimeKpis = {
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
  snacks: 0,
  transports: 0,
};

function toIsoDate(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function shiftDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

function operationalWindowStart() {
  const date = new Date();
  const day = date.getDay() || 7;
  date.setDate(date.getDate() - (day - 1) - 28);
  return toIsoDate(date);
}

function dayBeforeIsoDate(isoDate: string) {
  const date = new Date(`${isoDate}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return toIsoDate(date);
}

function defaultPeriod(): Period {
  return { from: operationalWindowStart(), to: shiftDays(365) };
}

function OvertimePage() {
  const { session } = Route.useRouteContext() as { session: SessionInfo };
  const s = session;
  const roleSet = new Set(s.roles.length > 0 ? s.roles : s.role ? [s.role] : []);
  const isAdmin = roleSet.has("admin");
  const isManager = roleSet.has("manager") || isAdmin;
  const canRequest = roleSet.has("leader") || isAdmin || roleSet.has("measurement_control");
  const isMeasurementControl = roleSet.has("measurement_control");
  const isLogistics = roleSet.has("logistics");
  const canManageDailyRequests = isLogistics || isAdmin;
  const logisticsOnly = isLogistics && roleSet.size === 1;
  const canExportOvertime =
    isMeasurementControl || isAdmin || roleSet.has("manager") || isLogistics;
  const [tab, setTab] = useState<
    "list" | "queue" | "employees" | "export" | "weekly_export" | "archives"
  >(
    logisticsOnly ? "export" : canRequest ? "list" : isMeasurementControl ? "export" : "queue",
  );
  const loadOvertimeExportDates = useServerFn(listOvertimeExportDates);
  const [period] = useState<Period>(() => defaultPeriod());
  // A exportação diária sempre carrega uma janela fixa em torno do dia atual;
  // o filtro de período global não se aplica a essa aba.
  const exportPeriod = useMemo(
    () => ({ from: operationalWindowStart(), to: shiftDays(365) }),
    [],
  );
  const [exportDate, setExportDate] = useState(() => toIsoDate(new Date()));
  const exportDateOptions = useQuery({
    queryKey: ["overtime-export-dates", s.userId, s.worksiteId, exportPeriod.from, exportPeriod.to],
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    enabled: canExportOvertime && tab === "export",
    queryFn: async () => {
      const result = await withExportTimeout(
        loadOvertimeExportDates({
          data: { dateFrom: exportPeriod.from, dateTo: exportPeriod.to },
        }),
      );
      if (!result.ok) throw new Error(result.error);
      return result.dates ?? [];
    },
  });
  const [showNew, setShowNew] = useState(false);
  const [editingRequest, setEditingRequest] = useState<OvertimeRow | null>(null);
  const [deletingRequest, setDeletingRequest] = useState<OvertimeRow | null>(null);
  const [summaryDate, setSummaryDate] = useState(() => toIsoDate(new Date()));
  const [filteredKpiRows, setFilteredKpiRows] = useState<OvertimeRow[] | null>(null);
  const [exportKpis, setExportKpis] = useState<OvertimeKpis>(EMPTY_OVERTIME_KPIS);

  function selectTab(nextTab: typeof tab) {
    setFilteredKpiRows(null);
    setTab(nextTab);
  }

  const qc = useQueryClient();
  const requests = useQuery({
    queryKey: ["overtime-requests", s.userId, isManager, tab, period.from, period.to, s.worksiteId],
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    enabled: tab === "list" || (!logisticsOnly && tab === "queue"),
    queryFn: async ({ signal }) => {
      const pageSize = 1000;
      const allRows: OvertimeRow[] = [];
      let from = 0;

      while (true) {
        let request = (supabase as any)
          .from("overtime_requests")
          .select(
            "id,batch_id,request_number,requester_user_id,requester_name,requester_email,employee_name,employee_registration,employee_external_id,employee_role,activity_id,week_id,order_number,pt_number,service_description,overtime_date,entry_time,departure_time,needs_snack,needs_transport,justification,status,manager_comment,decided_by_name,decided_at,version,created_at,source_type,source_scheduled_transport_id",
          )
          .eq("worksite_id", s.worksiteId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, from + pageSize - 1);
        if (tab === "list") request = request.eq("requester_user_id", s.userId);
        if (period.from) request = request.gte("overtime_date", period.from);
        if (period.to) request = request.lte("overtime_date", period.to);
        const { data, error } = await request.abortSignal(signal);
        if (error) throw error;

        const page = (data ?? []) as OvertimeRow[];
        allRows.push(...page);
        if (page.length < pageSize) break;
        from += pageSize;
      }

      return allRows;
    },
  });

  const rows = useMemo(() => requests.data ?? [], [requests.data]);
  const myRows = useMemo(
    () => rows.filter((row) => row.requester_user_id === s.userId),
    [rows, s.userId],
  );
  const kpiBaseRows = useMemo(() => {
    if (filteredKpiRows && ["export", "list", "queue"].includes(tab)) return filteredKpiRows;
    if (tab === "list") return myRows;
    return rows;
  }, [filteredKpiRows, tab, myRows, rows]);
  const summaryRows = kpiBaseRows;
  const calculatedKpis = useMemo(() => {
    // Na exportação, resume todos os registros; em Minhas solicitações, somente os do usuário atual.
    const operationalRows = summaryRows.filter((row) => row.status !== "cancelled");
    const total = operationalRows.length;
    const pending = operationalRows.filter((row) => row.status === "pending").length;
    const approved = operationalRows.filter((row) => row.status === "approved").length;
    const rejected = operationalRows.filter((row) => row.status === "rejected").length;
    const snacks = operationalRows.filter(
      (row) => row.needs_snack && row.status === "approved",
    ).length;
    const transports = operationalRows.filter(
      (row) => row.needs_transport && row.status === "approved",
    ).length;
    return { total, pending, approved, rejected, snacks, transports };
  }, [summaryRows]);
  const kpis = tab === "export" ? exportKpis : calculatedKpis;

  return (
    <main className="mx-auto w-full max-w-none overflow-x-hidden px-3 py-4 sm:px-6 sm:py-6">
      <PageHeader
        eyebrow="Operação"
        title="Hora Extra"
        description={
          logisticsOnly
            ? "Transportes de colaboradores em horas extras."
            : "Solicitação e aprovação de horas extras da equipe."
        }
        actions={
          canRequest && (
            <button onClick={() => setShowNew(true)} className="btn-primary text-[12px]">
              <Plus className="h-3.5 w-3.5" /> Nova solicitação
            </button>
          )
        }
      />

      {!logisticsOnly && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <KpiCard
            label="Total de colaboradores"
            value={kpis.total}
            icon={<ListChecks className="h-3.5 w-3.5" />}
          />
          <KpiCard
            label="Pendentes"
            value={kpis.pending}
            tone="warning"
            icon={<Clock className="h-3.5 w-3.5" />}
          />
          <KpiCard
            label="Aprovadas"
            value={kpis.approved}
            tone="success"
            icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          />
          <KpiCard
            label="Reprovadas"
            value={kpis.rejected}
            tone="destructive"
            icon={<XCircle className="h-3.5 w-3.5" />}
          />
          <KpiCard
            label="Lanches aprovados"
            value={kpis.snacks}
            tone="primary"
            icon={<Utensils className="h-3.5 w-3.5" />}
          />
          <KpiCard
            label="Transportes aprovados"
            value={kpis.transports}
            tone="primary"
            icon={<Bus className="h-3.5 w-3.5" />}
          />
        </div>
      )}

      <div className="mb-3 flex w-full max-w-full overflow-x-auto rounded-md border border-border bg-card p-1 text-[12px] sm:inline-flex sm:w-auto">
        {canExportOvertime && (
          <TabBtn active={tab === "export"} onClick={() => selectTab("export")}>
            Exportação diária
          </TabBtn>
        )}
        {isMeasurementControl && (
          <TabBtn active={tab === "weekly_export"} onClick={() => selectTab("weekly_export")}>
            Exportação semanal
          </TabBtn>
        )}
        {(canRequest || isManager || isLogistics) && (
          <TabBtn active={tab === "list"} onClick={() => selectTab("list")}>
            Minhas solicitações
          </TabBtn>
        )}
        {isManager && (
          <TabBtn active={tab === "queue"} onClick={() => selectTab("queue")}>
            Aprovações{" "}
            {kpis.pending > 0 && (
              <span className="ml-1 rounded bg-warning/20 px-1 text-[10px] text-warning-foreground">
                {kpis.pending}
              </span>
            )}
          </TabBtn>
        )}
        {(isManager || isLogistics) && (
          <TabBtn active={tab === "employees"} onClick={() => selectTab("employees")}>
            Colaboradores
          </TabBtn>
        )}
        {isAdmin && (
          <TabBtn active={tab === "archives"} onClick={() => selectTab("archives")}>
            Arquivos históricos
          </TabBtn>
        )}
      </div>

      {tab === "export" && canExportOvertime && (
        <ApprovedDailyExport
          cacheScope={`${s.userId}:${s.worksiteId}`}
          transportOnly={isLogistics}
          selectedDate={exportDate}
          availableDates={exportDateOptions.data ?? [exportDate]}
          dateFrom={exportPeriod.from}
          dateTo={exportPeriod.to}
          loadingDates={exportDateOptions.isLoading}
          datesError={exportDateOptions.error}
          onRetry={() => {
            void exportDateOptions.refetch();
          }}
          onSelectedDateChange={setExportDate}
          onKpiChange={setExportKpis}
          canManageRequests={canManageDailyRequests || isMeasurementControl}
          canDeleteRequests={canManageDailyRequests}
          onEdit={setEditingRequest}
          onDelete={setDeletingRequest}
        />
      )}

      {tab === "weekly_export" && isMeasurementControl && <WeeklyActivityExport />}

      {tab === "list" && (canRequest || isManager || isLogistics) && (
        <MyRequests
          rows={myRows}
          onFilteredRowsChange={setFilteredKpiRows}
          onEdit={setEditingRequest}
          onDelete={setDeletingRequest}
          onCancel={async (row) => {
            if (!confirm(`Cancelar solicitação #${row.request_number}?`)) return;
            try {
              const res = await cancelOvertimeRequest({
                data: { id: row.id, expectedVersion: row.version },
              });
              if (!res.ok) return toast.error(res.error);
              toast.success("Solicitação cancelada.");
              qc.invalidateQueries({ queryKey: ["overtime-requests"] });
              qc.invalidateQueries({ queryKey: ["overtime-export-rows"] });
              qc.invalidateQueries({ queryKey: ["overtime-export-page"] });
              qc.invalidateQueries({ queryKey: ["overtime-export-metadata"] });
              qc.invalidateQueries({ queryKey: ["overtime-export-dates"] });
              qc.invalidateQueries({ queryKey: ["overtime-transport-rows"] });
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Não foi possível cancelar a solicitação.",
              );
            }
          }}
        />
      )}

      {tab === "queue" && isManager && (
        <ApprovalQueue
          rows={rows}
          selectedDate={summaryDate}
          onSelectedDateChange={setSummaryDate}
          onFilteredRowsChange={setFilteredKpiRows}
          onDecided={() => {
            qc.invalidateQueries({ queryKey: ["overtime-requests"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-rows"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-page"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-metadata"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-dates"] });
            qc.invalidateQueries({ queryKey: ["overtime-transport-rows"] });
          }}
        />
      )}

      {tab === "employees" && (isManager || isLogistics) && <EmployeeManagement readOnly={false} />}

      {tab === "archives" && isAdmin && <OperationalArchives />}

      {showNew && canRequest && (
        <NewRequestModal
          key={`${s.userId}:${s.worksiteId}`}
          onClose={() => setShowNew(false)}
          onCreated={() => {
            setShowNew(false);
            qc.invalidateQueries({ queryKey: ["overtime-requests"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-rows"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-page"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-metadata"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-dates"] });
            qc.invalidateQueries({ queryKey: ["overtime-transport-rows"] });
          }}
        />
      )}
      {editingRequest && (
        <EditOvertimeRequestModal
          row={editingRequest}
          onClose={() => setEditingRequest(null)}
          onSaved={() => {
            setEditingRequest(null);
            qc.invalidateQueries({ queryKey: ["overtime-requests"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-rows"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-page"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-metadata"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-dates"] });
          }}
        />
      )}
      {deletingRequest && (
        <DeleteOvertimeRequestModal
          row={deletingRequest}
          onClose={() => setDeletingRequest(null)}
          onDeleted={() => {
            setDeletingRequest(null);
            qc.invalidateQueries({ queryKey: ["overtime-requests"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-rows"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-page"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-metadata"] });
            qc.invalidateQueries({ queryKey: ["overtime-export-dates"] });
          }}
        />
      )}
    </main>
  );
}

type OperationalArchiveRow = {
  id: string;
  cutoff_date: string;
  status: "prepared" | "finalized" | "cancelled";
  overtime_count: number;
  scale_change_count: number;
  prepared_at: string;
  finalized_at: string | null;
};

const ARCHIVE_COLUMN_LABELS: Record<string, string> = {
  id: "ID do registro",
  request_number: "Nº da solicitação",
  batch_id: "ID do lote",
  worksite_id: "ID da obra",
  requester_user_id: "ID de quem solicitou",
  requester_name: "Quem solicitou",
  requester_email: "E-mail do solicitante",
  employee_master_id: "ID do colaborador",
  employee_external_id: "ID externo do colaborador",
  employee_registration: "Matrícula",
  employee_name: "Colaborador",
  employee_role: "Função",
  employee_address: "Endereço",
  employee_neighborhood: "Bairro",
  employee_city: "Cidade",
  employee_phone: "Telefone",
  employee_message_contact: "Contato para recado",
  employee_transport_line: "Linha de transporte",
  activity_id: "ID da atividade",
  week_id: "ID da semana",
  order_number: "Ordem",
  service_description: "Serviço / O que será feito",
  overtime_date: "Data da hora extra",
  transport_date: "Data da mudança de escala",
  entry_time: "Horário de entrada",
  departure_time: "Horário de saída",
  needs_snack: "Precisa de lanche",
  needs_transport: "Precisa de transporte",
  justification: "Justificativa",
  observation: "Observação",
  status: "Status",
  manager_comment: "Comentário da decisão",
  decided_by_user_id: "ID de quem decidiu",
  decided_by_name: "Decidido por",
  decided_by_email: "E-mail de quem decidiu",
  decided_at: "Data/hora da decisão",
  cancelled_by_user_id: "ID de quem cancelou",
  cancelled_by_name: "Cancelado por",
  cancelled_at: "Data/hora do cancelamento",
  updated_by_user_id: "ID da última alteração",
  updated_by_name: "Última alteração por",
  source_type: "Origem",
  source_scheduled_transport_id: "ID da mudança de escala de origem",
  version: "Versão",
  created_at: "Criado em",
  updated_at: "Atualizado em",
  worksite_code: "Código da obra",
  worksite_name: "Nome da obra",
  worksite_active: "Obra ativa",
  batch_start_date: "Início do lote",
  batch_end_date: "Fim do lote",
  batch_weekdays: "Dias da semana do lote",
  batch_entry_time: "Entrada definida no lote",
  batch_departure_time: "Saída definida no lote",
  batch_needs_snack: "Lanche definido no lote",
  batch_needs_transport: "Transporte definido no lote",
  batch_order_number: "Ordem do lote",
  batch_service_description: "Serviço definido no lote",
  batch_observation: "Observação do lote",
  batch_created_by_user_id: "ID de quem criou o lote",
  batch_created_by_name: "Lote criado por",
  batch_created_by_email: "E-mail de quem criou o lote",
  batch_created_at: "Lote criado em",
  batch_updated_at: "Lote atualizado em",
};

const ARCHIVE_COLUMN_ORDER = Object.keys(ARCHIVE_COLUMN_LABELS);

function formatArchiveCell(value: unknown) {
  if (value === true) return "Sim";
  if (value === false) return "Não";
  if (value == null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function mapArchivePayload(payload: Record<string, unknown>) {
  const keys = [
    ...ARCHIVE_COLUMN_ORDER.filter((key) => key in payload),
    ...Object.keys(payload).filter((key) => !(key in ARCHIVE_COLUMN_LABELS)).sort(),
  ];
  return Object.fromEntries(
    keys.map((key) => [ARCHIVE_COLUMN_LABELS[key] ?? key, formatArchiveCell(payload[key])]),
  );
}

function OperationalArchives() {
  const qc = useQueryClient();
  const listArchives = useServerFn(listOperationalArchives);
  const prepareArchive = useServerFn(prepareOperationalArchive);
  const loadArchiveRows = useServerFn(loadOperationalArchivePage);
  const finalizeArchive = useServerFn(finalizeOperationalArchive);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [downloadProgress, setDownloadProgress] = useState("");
  const cutoffDate = useMemo(() => operationalWindowStart(), []);
  const archives = useQuery({
    queryKey: ["operational-archives"],
    queryFn: async () => {
      const result = await listArchives();
      if (!result.ok) throw new Error(result.error);
      return (result.archives ?? []) as OperationalArchiveRow[];
    },
  });
  const latestFinalizedArchive = archives.data?.find((archive) => archive.status === "finalized");
  const archivedThrough = latestFinalizedArchive
    ? dayBeforeIsoDate(latestFinalizedArchive.cutoff_date)
    : null;

  async function handlePrepare() {
    if (
      !confirm(
        `Preparar para arquivamento todos os registros anteriores a ${formatDate(cutoffDate)}, inclusive os pendentes? Nenhum registro será removido nesta etapa.`,
      )
    )
      return;
    setPreparing(true);
    try {
      const result = await prepareArchive({ data: { cutoffDate } });
      if (!result.ok) return toast.error(result.error);
      toast.success("Arquivo preparado. Baixe e confira antes de finalizar.");
      await qc.invalidateQueries({ queryKey: ["operational-archives"] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível preparar o arquivo.");
    } finally {
      setPreparing(false);
    }
  }

  async function handleDownload(archive: OperationalArchiveRow) {
    setBusyId(archive.id);
    try {
      setDownloaded((current) => { const next = new Set(current); next.delete(archive.id); return next; });
      const rows = await collectArchiveDownload(archive, async (offset) => {
        const result = await loadArchiveRows({ data: { archiveId: archive.id, offset } });
        if (!result.ok) throw new Error(result.error);
        return result;
      }, (loaded, total) => setDownloadProgress(`Baixando ${loaded.toLocaleString("pt-BR")} de ${total.toLocaleString("pt-BR")} registros…`));
      const overtime = rows
        .filter((row: any) => row.source_type === "overtime")
        .map((row: any) => mapArchivePayload(row.payload ?? {}));
      const scaleChanges = rows
        .filter((row: any) => row.source_type === "scale_change")
        .map((row: any) => mapArchivePayload(row.payload ?? {}));
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      const overtimeSheet = XLSX.utils.json_to_sheet(overtime.length ? overtime : [{ Informação: "Sem registros" }]);
      const scaleSheet = XLSX.utils.json_to_sheet(
        scaleChanges.length ? scaleChanges : [{ Informação: "Sem registros" }],
      );
      XLSX.utils.book_append_sheet(workbook, overtimeSheet, "Horas extras");
      XLSX.utils.book_append_sheet(workbook, scaleSheet, "Mudanças de escala");
      XLSX.writeFile(workbook, `historico-operacional-ate-${archive.cutoff_date}.xlsx`);
      setDownloaded((current) => new Set(current).add(archive.id));
      toast.success("Arquivo histórico baixado.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível baixar o arquivo.");
    } finally {
      setBusyId(null);
      setDownloadProgress("");
    }
  }

  async function handleFinalize(archive: OperationalArchiveRow) {
    if (!downloaded.has(archive.id)) {
      return toast.error("Baixe o arquivo antes de finalizar o arquivamento.");
    }
    if (
      !confirm(
        `Confirmar a retirada de ${archive.overtime_count} hora(s) extra(s) e ${archive.scale_change_count} mudança(s) de escala da base operacional? O histórico permanecerá guardado.`,
      )
    )
      return;
    setBusyId(archive.id);
    try {
      const result = await finalizeArchive({ data: { archiveId: archive.id } });
      if (!result.ok) return toast.error(result.error);
      toast.success("Arquivamento finalizado com conferência de quantidades.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["operational-archives"] }),
        qc.invalidateQueries({ queryKey: ["overtime-requests"] }),
        qc.invalidateQueries({ queryKey: ["overtime-export-dates"] }),
        qc.invalidateQueries({ queryKey: ["scheduled-transport"] }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível finalizar o arquivo.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Panel title="Arquivos históricos" description="Arquiva todos os registros antigos, inclusive pendentes, sem perder o histórico.">
      <div className="flex flex-col gap-3 p-3">
        {archivedThrough && (
          <div className="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-[12px]">
            <span className="font-semibold text-foreground">Histórico já arquivado:</span>{" "}
            <span className="text-muted-foreground">
              todos os registros até {formatDate(archivedThrough)} estão preservados no histórico.
            </span>
          </div>
        )}
        <div className="flex flex-col justify-between gap-2 rounded-md border border-border bg-muted/30 p-3 sm:flex-row sm:items-center">
          <div className="text-[12px]">
            <p className="font-semibold text-foreground">Janela operacional atual</p>
            <p className="text-muted-foreground">
              Registros desde {formatDate(cutoffDate)} e todas as programações futuras permanecem nas telas.
            </p>
          </div>
          <button className="btn-primary" disabled={preparing || busyId !== null} onClick={handlePrepare}>
            <Archive className="h-4 w-4" /> {preparing ? "Preparando…" : "Preparar arquivo"}
          </button>
        </div>

        {downloadProgress && <p role="status" aria-live="polite" className="text-xs text-muted-foreground">{downloadProgress}</p>}
        {archives.isLoading ? (
          <p className="py-6 text-center text-[12px] text-muted-foreground">Carregando arquivos…</p>
        ) : archives.isError ? (
          <p className="py-6 text-center text-[12px] text-destructive">
            {archives.error instanceof Error ? archives.error.message : "Falha ao carregar arquivos."}
          </p>
        ) : (archives.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhum arquivo preparado" description="Prepare o primeiro período quando desejar arquivar os registros antigos." />
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[760px] text-left text-[12px]">
              <thead className="bg-muted/60 text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Período arquivado</th>
                  <th className="px-3 py-2">Horas extras</th>
                  <th className="px-3 py-2">Mudanças de escala</th>
                  <th className="px-3 py-2">Preparado em</th>
                  <th className="px-3 py-2">Situação</th>
                  <th className="px-3 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {archives.data?.map((archive) => (
                  <tr key={archive.id} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">
                      Até {formatDate(dayBeforeIsoDate(archive.cutoff_date))}
                    </td>
                    <td className="px-3 py-2">{archive.overtime_count}</td>
                    <td className="px-3 py-2">{archive.scale_change_count}</td>
                    <td className="px-3 py-2">{formatDateTime(archive.prepared_at)}</td>
                    <td className="px-3 py-2">
                      {archive.status === "finalized" ? "Finalizado" : "Aguardando conferência"}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-2">
                        <button className="btn-primary" disabled={busyId !== null || preparing} onClick={() => handleDownload(archive)}>
                          <Download className="h-3.5 w-3.5" /> Baixar Excel
                        </button>
                        {archive.status === "prepared" && (
                          <button className="btn-primary" disabled={busyId !== null || preparing || !downloaded.has(archive.id)} onClick={() => handleFinalize(archive)}>
                            Finalizar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Panel>
  );
}

function TabBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "min-w-max flex-1 rounded px-3 py-2 font-medium transition-colors sm:flex-none sm:py-1.5",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

/* ---------- Weekly activity export ---------- */
function WeeklyActivityExport() {
  const {session}=Route.useRouteContext() as {session:SessionInfo};
  const loadWeeks=useServerFn(getVisibleWeeks), loadExportRows=useServerFn(getWeeklyActivityExportRows);
  const [selectedWeekId, setSelectedWeekId] = useState("");
  const weeks = useQuery({queryKey:["measurement-weeks",session.userId,session.worksiteId],queryFn:({signal})=>loadWeeks({signal}),retry:false});
  const effectiveWeekId = selectedWeekId || weeks.data?.[0]?.id || "";
  const selectedWeek = (weeks.data ?? []).find((week:any) => week.id === effectiveWeekId);
  const activities = useQuery({queryKey:["measurement-weekly-export",session.userId,session.worksiteId,effectiveWeekId],enabled:Boolean(effectiveWeekId),queryFn:({signal})=>loadExportRows({data:{weekId:effectiveWeekId},signal}),retry:false});

  async function exportWeeklyExcel() {
    const XLSX = await import("xlsx");
    if (!selectedWeek || !activities.data?.length) {
      return toast.error(
        "Esta semana não possui atividades apontadas como executadas ou não executadas.",
      );
    }
    const responsibleHeader = "Responsável pela informação";
    const reportedAtHeader = "Data da informação";
    const headers = [...WEEKLY_ACTIVITY_EXPORT_COLUMNS, responsibleHeader, reportedAtHeader];
    const values = activities.data.map((activity) => {
      const planning = (activity.planning_data ?? {}) as Record<string, unknown>;
      return headers.map((header) => {
        if (header === "Status") return activity.status;
        if (header === "Justificativa") return activity.justification ?? "";
        if (header === "Observações") return activity.observation ?? "";
        if (header === responsibleHeader)
          return activity.reported_by_name || activity.reported_by_email || "";
        if (header === reportedAtHeader) return formatReportedDate(activity.reported_at);
        if (header === "Data início" || header === "Data fim")
          return formatPlanningDate(planning[header]);
        return planning[header] ?? "";
      });
    });
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...values]);
    sheet["!cols"] = headers.map((header) => ({
      wch:
        header === "TxtDesc.Oper."
          ? 42
          : header === "Justificativa" || header === "Observações" || header === responsibleHeader
            ? 34
            : header === reportedAtHeader
              ? 18
              : Math.max(11, header.length + 2),
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Acompanhamento");
    XLSX.writeFile(workbook, selectedWeek.code.replace(/\//g, "-") + "-atividades-apontadas.xlsx");
    toast.success(activities.data.length + " atividade(s) exportada(s).");
  }

  return (
    <Panel
      title="Exportação semanal de atividades"
      description="Baixe as atividades apontadas pelos encarregados como EXECUTADO ou NÃO EXECUTADO."
      padded={false}
    >
      <div className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Field label="Semana">
          <select
            value={effectiveWeekId}
            onChange={(event) => setSelectedWeekId(event.target.value)}
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
          >
            {(weeks.data ?? []).map((week) => (
              <option key={week.id} value={week.id}>
                {week.label} · {formatDate(week.start_date)} a {formatDate(week.end_date)}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          onClick={exportWeeklyExcel}
          disabled={!selectedWeek || weeks.isError || activities.isError || activities.isLoading || !activities.data?.length}
          className="btn-primary min-h-10 w-full justify-center text-[12px] disabled:opacity-50 sm:w-auto"
        >
          <Download className="h-4 w-4" />{" "}
          {activities.isLoading ? "Carregando…" : "Exportar semana"}
        </button>
      </div>
      <div className="border-t border-border p-3 text-[12px] text-muted-foreground">
        {weeks.isError || activities.isError ? <span role="alert">Não foi possível carregar a exportação. <button className="btn-primary" onClick={()=>{void weeks.refetch();if(effectiveWeekId)void activities.refetch();}}>Tentar novamente</button></span> : activities.isLoading
          ? "Carregando atividades apontadas…"
          : (activities.data?.length ?? 0) +
            " atividade(s) com apontamento EXECUTADO ou NÃO EXECUTADO."}
      </div>
    </Panel>
  );
}

/* ---------- Approved daily export ---------- */
function ApprovedDailyExport({
  cacheScope,
  transportOnly = false,
  selectedDate,
  availableDates,
  dateFrom,
  dateTo,
  loadingDates = false,
  datesError = null,
  onRetry,
  onSelectedDateChange,
  onKpiChange,
  canManageRequests = false,
  canDeleteRequests = false,
  onEdit,
  onDelete,
}: {
  cacheScope: string;
  transportOnly?: boolean;
  selectedDate: string;
  availableDates: string[];
  dateFrom: string;
  dateTo: string;
  loadingDates?: boolean;
  datesError?: Error | null;
  onRetry?: () => void;
  onSelectedDateChange: (date: string) => void;
  onKpiChange: (kpis: OvertimeKpis) => void;
  canManageRequests?: boolean;
  canDeleteRequests?: boolean;
  onEdit?: (row: OvertimeRow) => void;
  onDelete?: (row: OvertimeRow) => void;
}) {
  const loadOvertimeForExport = useServerFn(listOvertimeForExport);
  const loadOvertimeExportPage = useServerFn(listOvertimeExportPage);
  const [exporting, setExporting] = useState(false);
  const [selectedEntryTime, setSelectedEntryTime] = useState("");
  const [selectedDepartureTime, setSelectedDepartureTime] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [selectedPt, setSelectedPt] = useState("all");
  const ptMissing = selectedPt === "missing";
  const ptNumber = selectedPt.startsWith("pt:") ? selectedPt.slice(3) : "";
  const [transportFilter, setTransportFilter] = useState<"all" | "yes" | "no">(
    transportOnly ? "yes" : "all",
  );
  const deferredEmployeeSearch = useDeferredValue(employeeSearch);
  const effectiveDate = selectedDate || availableDates[0] || "";
  const pageSize = 30;
  const [page, setPage] = useState(1);
  const [filterMetadata, setFilterMetadata] = useState<{
    ptNumbers: string[];
    entryTimes: string[];
    departureTimes: string[];
    kpis: OvertimeKpis;
  }>({ ptNumbers: [], entryTimes: [], departureTimes: [], kpis: EMPTY_OVERTIME_KPIS });
  const dateScope =
    effectiveDate === "all"
      ? { dateFrom, dateTo }
      : { dateFrom: effectiveDate, dateTo: effectiveDate };
  const pageQuery = useQuery({
    queryKey: [
      "overtime-export-page",
      cacheScope,
      effectiveDate,
      dateFrom,
      dateTo,
      selectedEntryTime,
      selectedDepartureTime,
      transportFilter,
      deferredEmployeeSearch,
      ptNumber,
      ptMissing,
      page,
    ],
    enabled: Boolean(effectiveDate),
    staleTime: 30 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const result = await withExportTimeout(
        loadOvertimeExportPage({
          data: {
            ...dateScope,
            entryTime: selectedEntryTime || undefined,
            departureTime: selectedDepartureTime || undefined,
            transport: transportOnly ? "yes" : transportFilter,
            employeeSearch: deferredEmployeeSearch,
            ptNumber,
            ptMissing,
            page,
            pageSize,
            includeMetadata: false,
          },
        }),
      );
      if (!result.ok) throw new Error(result.error);
      return result;
    },
  });
  const metadataQuery = useQuery({
    queryKey: [
      "overtime-export-metadata",
      cacheScope,
      effectiveDate,
      dateFrom,
      dateTo,
      selectedEntryTime,
      selectedDepartureTime,
      transportFilter,
      deferredEmployeeSearch,
      ptNumber,
      ptMissing,
    ],
    enabled: Boolean(effectiveDate),
    staleTime: 30 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const result = await withExportTimeout(
        loadOvertimeExportPage({
          data: {
            ...dateScope,
            entryTime: selectedEntryTime || undefined,
            departureTime: selectedDepartureTime || undefined,
            transport: transportOnly ? "yes" : transportFilter,
            employeeSearch: deferredEmployeeSearch,
            ptNumber,
            ptMissing,
            page: 1,
            pageSize: 1,
            includeMetadata: true,
          },
        }),
      );
      if (!result.ok) throw new Error(result.error);
      return result;
    },
  });
  const dailyRows = (pageQuery.data?.rows ?? []) as OvertimeRow[];
  const availableEntryTimes = filterMetadata.entryTimes;
  const availableDepartureTimes = filterMetadata.departureTimes;
  const totalRows = pageQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalRows / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginatedDailyRows = dailyRows;

  useEffect(() => {
    if (!metadataQuery.data?.kpis) return;
    const nextMetadata = {
      ptNumbers: (metadataQuery.data.ptNumbers ?? []) as string[],
      entryTimes: (metadataQuery.data.entryTimes ?? []) as string[],
      departureTimes: (metadataQuery.data.departureTimes ?? []) as string[],
      kpis: metadataQuery.data.kpis as OvertimeKpis,
    };
    setFilterMetadata(nextMetadata);
    onKpiChange(nextMetadata.kpis);
  }, [metadataQuery.data, onKpiChange]);
  useEffect(() => {
    if (!metadataQuery.data?.kpis) return;
    const entryTimes = (metadataQuery.data.entryTimes ?? []) as string[];
    const departureTimes = (metadataQuery.data.departureTimes ?? []) as string[];
    if (selectedEntryTime && !entryTimes.includes(selectedEntryTime)) {
      setSelectedEntryTime("");
      setSelectedDepartureTime("");
      return;
    }
    if (selectedDepartureTime && !departureTimes.includes(selectedDepartureTime)) {
      setSelectedDepartureTime("");
    }
  }, [metadataQuery.data, selectedDepartureTime, selectedEntryTime]);
  useEffect(() => {
    if (!pageQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [page, pageCount, pageQuery.isLoading]);
  useEffect(
    () => setPage(1),
    [
      effectiveDate,
      selectedEntryTime,
      selectedDepartureTime,
      transportFilter,
      deferredEmployeeSearch,
      ptNumber,
      ptMissing,
    ],
  );

  async function exportDailyExcel() {
    if (!effectiveDate || totalRows === 0) {
      toast.error("Não há solicitações de hora extra para exportar com os filtros atuais.");
      return;
    }

    setExporting(true);
    try {
      const exportDateLabel = effectiveDate === "all" ? "todos-os-dias" : effectiveDate;
      const exportResult = await withExportTimeout(
        loadOvertimeForExport({
          data: {
            ...dateScope,
            entryTime: selectedEntryTime || undefined,
            departureTime: selectedDepartureTime || undefined,
            transport: transportOnly ? "yes" : transportFilter,
            employeeSearch: deferredEmployeeSearch,
            ptNumber,
            ptMissing,
            includeEmployeeDetails: transportOnly,
          },
        }),
        60_000,
      );
      if (!exportResult.ok) throw new Error(exportResult.error);
      const exportRows = exportResult.rows as OvertimeRow[];
      if (!transportOnly) {
        const XLSX = await import("xlsx");
        const regularValues = exportRows.map(mapRegularOvertimeExportRow);
        const sheet = XLSX.utils.aoa_to_sheet([
          [...REGULAR_OVERTIME_EXPORT_HEADERS],
          ...regularValues,
        ]);
        sheet["!cols"] = REGULAR_OVERTIME_EXPORT_WIDTHS.map((wch) => ({ wch }));
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, "Horas extras");
        XLSX.writeFile(workbook, "horas-extras-" + exportDateLabel + ".xlsx");
        toast.success(exportRows.length + " registro(s) exportado(s).");
        return;
      }
      const detailedRows = exportRows;
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "NEXO";
      workbook.created = new Date();
      const worksheet = workbook.addWorksheet("Transportes", {
        views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      });
      const logisticsValues = detailedRows.map(mapLogisticsExportRow);
      worksheet.addTable({
        name: "TabelaTransportes",
        ref: "A1",
        headerRow: true,
        totalsRow: false,
        style: {
          theme: "TableStyleMedium2",
          showFirstColumn: false,
          showLastColumn: false,
          showRowStripes: true,
          showColumnStripes: false,
        },
        columns: LOGISTICS_EXPORT_HEADERS.map((name) => ({ name, filterButton: true })),
        rows: logisticsValues,
      });
      LOGISTICS_EXPORT_WIDTHS.forEach((width, index) => {
        worksheet.getColumn(index + 1).width = width;
      });
      worksheet.getRow(1).height = 26;
      worksheet.getRow(1).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      for (let rowNumber = 2; rowNumber <= logisticsValues.length + 1; rowNumber += 1) {
        for (let column = 1; column <= LOGISTICS_EXPORT_HEADERS.length; column += 1) {
          worksheet.getRow(rowNumber).getCell(column).alignment = {
            vertical: "top",
            wrapText: true,
          };
        }
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "transportes-" + exportDateLabel + ".xlsx";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
      toast.success(detailedRows.length + " colaborador(es) exportado(s) em tabela.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível gerar a tabela de transportes.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <Panel
      title="Exportação de horas extras"
      description="Consulte e exporte pendentes, aprovadas e reprovadas. Solicitações canceladas não são incluídas."
      padded={false}
    >
      <div className="flex flex-col gap-3 border-b border-border p-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full min-w-0 sm:max-w-xs">
          <Field label="Buscar colaborador">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={employeeSearch}
                onChange={(event) => setEmployeeSearch(event.target.value)}
                placeholder="Nome, matrícula ou ID…"
                className="input-base block min-w-0 w-full max-w-full pl-7 text-[12px]"
              />
            </div>
          </Field>
        </div>
        {!transportOnly && <div className="w-full min-w-0 sm:max-w-xs">
          <Field label="Filtrar por Nº PT">
            <select aria-label="Filtrar por Nº PT" value={selectedPt} onChange={(event) => setSelectedPt(event.target.value)}
              className="input-base w-full text-[12px]">
              <option value="all">Todas as PTs</option>
              <option value="missing">PT não informada</option>
              {ptNumber && !filterMetadata.ptNumbers.includes(ptNumber) && <option value={`pt:${ptNumber}`}>{ptNumber}</option>}
              {filterMetadata.ptNumbers.map((pt) => <option key={pt} value={`pt:${pt}`}>{pt}</option>)}
            </select>
          </Field>
        </div>}
        <div className="w-full min-w-0 sm:max-w-xs">
          <Field label="Data da hora extra">
            <DateRecordCalendar
              value={effectiveDate}
              availableDates={availableDates}
              onChange={(date) => {
                onSelectedDateChange(date);
                setSelectedEntryTime("");
                setSelectedDepartureTime("");
              }}
              disabled={availableDates.length === 0}
            />
          </Field>
        </div>
        <div className="w-full min-w-0 sm:max-w-[180px]">
          <Field label="Hora de entrada">
            <select
              value={selectedEntryTime}
              onChange={(event) => {
                setSelectedEntryTime(event.target.value);
                setSelectedDepartureTime("");
              }}
              className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
            >
              <option value="">Todas</option>
              {availableEntryTimes.map((time) => (
                <option key={time} value={time}>
                  {time.replace(/^0/, "")}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="w-full min-w-0 sm:max-w-[180px]">
          <Field label="Hora de saída">
            <select
              value={selectedDepartureTime}
              onChange={(event) => setSelectedDepartureTime(event.target.value)}
              className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
            >
              <option value="">Todas</option>
              {availableDepartureTimes.map((time) => (
                <option key={time} value={time}>
                  {time.replace(/^0/, "")}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="w-full min-w-0 sm:max-w-[200px]">
          <Field label="Transporte">
            <select
              value={transportFilter}
              onChange={(event) => {
                setTransportFilter(event.target.value as "all" | "yes" | "no");
                setSelectedEntryTime("");
                setSelectedDepartureTime("");
              }}
              className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
            >
              {!transportOnly && <option value="all">Todos</option>}
              <option value="yes">Com transporte</option>
              {!transportOnly && <option value="no">Sem transporte</option>}
            </select>
          </Field>
        </div>
        <button
          type="button"
          onClick={exportDailyExcel}
          disabled={!effectiveDate || totalRows === 0 || exporting}
          className="btn-primary min-h-10 w-full justify-center text-[12px] disabled:opacity-50 sm:w-auto"
        >
          <Download className="h-4 w-4" />{" "}
          {exporting
            ? "Preparando Excel…"
            : effectiveDate === "all"
              ? "Exportar todos"
              : "Exportar Excel do dia"}
        </button>
      </div>

      {datesError || pageQuery.error || metadataQuery.error ? (
        <div className="p-6 text-center">
          <div className="text-[13px] font-semibold text-destructive">
            Não foi possível carregar a exportação diária
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            Verifique a conexão e tente novamente.
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={() => {
                onRetry();
                void pageQuery.refetch();
                void metadataQuery.refetch();
              }}
              className="btn-secondary mt-3 text-[12px]"
            >
              Tentar novamente
            </button>
          )}
        </div>
      ) : loadingDates || pageQuery.isLoading || metadataQuery.isLoading ? (
        <div className="p-6 text-center text-[12px] text-muted-foreground">
          Carregando horas extras do dia…
        </div>
      ) : totalRows === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<Timer className="h-4 w-4" />}
            title="Nenhuma solicitação de hora extra com os filtros atuais"
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 p-3 md:hidden">
            {paginatedDailyRows.map((row) => (
              <article
                key={row.id}
                className="min-w-0 rounded-lg border border-border bg-card p-3 text-[12px] shadow-sm"
              >
                <div className="font-semibold text-foreground">{row.employee_name}</div>
                <div className="mt-0.5 break-words text-[11px] text-muted-foreground">
                  Chapa {row.employee_registration || "—"} · ID {row.employee_external_id || "—"} ·{" "}
                  {row.employee_role}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div>
                    <b>Entrada:</b> {row.entry_time || "—"}
                  </div>
                  <div>
                    <b>Saída:</b> {row.departure_time}
                  </div>
                </div>
                <div className="mt-2 break-words">
                  <b>Solicitante:</b> {row.requester_name || row.requester_email}
                </div>
                <div className="mt-1 break-words">
                  <b>Lançado em:</b> {formatDateTime(row.created_at)}
                </div>
                <div className="mt-1 break-words">
                  <b>Ordem:</b> {row.order_number || "—"}
                </div>
                <div className="mt-1 break-words"><b>Nº PT:</b> {row.pt_number || "—"}</div>
                <div className="mt-1 break-words">
                  <b>Serviço:</b> {row.service_description}
                </div>
                <div className="mt-1 break-words">
                  <b>Transporte:</b> {row.needs_transport ? "Sim" : "Não"}
                </div>
                <div className="mt-1 break-words">
                  <b>Origem:</b>{" "}
                  {row.source_type === "scale_change" ? "Mudança de Escala" : "Manual"}
                </div>
                <div className="mt-1 break-words">
                  <b>Justificativa:</b> {row.justification}
                </div>
                {canManageRequests && (row.source_type === "manual" || row.source_type === "scale_change") && (
                  <div className="mt-3 flex gap-2 border-t border-border pt-3">
                    <button
                      onClick={() => onEdit?.(row)}
                      className="btn-secondary min-h-9 flex-1 justify-center text-[11px]"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </button>
                    {canDeleteRequests && row.source_type === "manual" && (<button
                      onClick={() => onDelete?.(row)}
                      className="min-h-9 flex-1 rounded border border-destructive/40 text-[11px] text-destructive hover:bg-destructive/10"
                    >
                      Excluir
                    </button>)}
                  </div>
                )}
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-[1400px] w-full text-[12px]">
              <thead className="border-b border-border bg-muted text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  {[
                    "Data",
                    "Chapa",
                    "ID",
                    "Nome",
                    "Função",
                    "Entrada",
                    "Saída",
                    "Solicitante",
                    "Lançado em",
                    "Ordem",
                    "Nº PT",
                    "Serviço",
                    "Transporte",
                    "Origem",
                    "Justificativa",
                    ...(canManageRequests ? ["Ações"] : []),
                  ].map((header) => (
                    <th key={header} className="px-3 py-2 text-left font-semibold">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {paginatedDailyRows.map((row) => (
                  <tr key={row.id} className="row-zebra align-top">
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(row.overtime_date)}</td>
                    <td className="px-3 py-2">{row.employee_registration || "—"}</td>
                    <td className="px-3 py-2">{row.employee_external_id || "—"}</td>
                    <td className="px-3 py-2">{row.employee_name}</td>
                    <td className="px-3 py-2">{row.employee_role}</td>
                    <td className="whitespace-nowrap px-3 py-2">{row.entry_time || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{row.departure_time}</td>
                    <td className="px-3 py-2">{row.requester_name || row.requester_email}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="px-3 py-2">{row.order_number || "—"}</td>
                    <td className="px-3 py-2">{row.pt_number || "—"}</td>
                    <td className="max-w-[280px] px-3 py-2">{row.service_description}</td>
                    <td className="px-3 py-2">{row.needs_transport ? "Sim" : "Não"}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {row.source_type === "scale_change" ? "Mudança de Escala" : "Manual"}
                    </td>
                    <td className="max-w-[280px] px-3 py-2">{row.justification}</td>
                    {canManageRequests && (
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {(row.source_type === "manual" || row.source_type === "scale_change") ? (
                          <div className="inline-flex gap-1.5">
                            <button
                              onClick={() => onEdit?.(row)}
                              className="rounded border border-border px-2 py-1 text-[11px] hover:bg-muted"
                            >
                              Editar
                            </button>
                            {canDeleteRequests && row.source_type === "manual" && (<button
                              onClick={() => onDelete?.(row)}
                              className="rounded border border-destructive/40 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                            >
                              Excluir
                            </button>)}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls
            page={currentPage}
            pageCount={pageCount}
            total={totalRows}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </Panel>
  );
}

/* ---------- Transport view (logistics) ---------- */
function TransportView({
  rows,
  loading,
  defaultOnlyTransport,
}: {
  rows: OvertimeRow[];
  loading: boolean;
  defaultOnlyTransport: boolean;
}) {
  const availableDates = useMemo(
    () => [...new Set(rows.map((row) => row.overtime_date))].sort((a, b) => b.localeCompare(a)),
    [rows],
  );
  const [selectedDate, setSelectedDate] = useState("");
  const [search, setSearch] = useState("");
  const [transportFilter, setTransportFilter] = useState<"all" | "yes" | "no">(
    defaultOnlyTransport ? "yes" : "all",
  );
  const effectiveDate = selectedDate || availableDates[0] || "";

  const dateRows = useMemo(
    () => rows.filter((row) => row.overtime_date === effectiveDate),
    [rows, effectiveDate],
  );
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return dateRows.filter((row) => {
      if (transportFilter === "yes" && !row.needs_transport) return false;
      if (transportFilter === "no" && row.needs_transport) return false;
      if (!term) return true;
      return [
        row.employee_name,
        row.employee_registration,
        row.employee_external_id ?? "",
        row.order_number ?? "",
      ]
        .join(" ")
        .toLocaleLowerCase("pt-BR")
        .includes(term);
    });
  }, [dateRows, search, transportFilter]);
  const pageSize = 30;
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginatedTransportRows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  useEffect(() => setPage(1), [effectiveDate, search, transportFilter]);

  const totalDay = dateRows.length;
  const transportDay = dateRows.filter((row) => row.needs_transport).length;

  async function exportExcel() {
    const XLSX = await import("xlsx");
    if (filtered.length === 0)
      return toast.error("Não há colaboradores para exportar com os filtros atuais.");
    const values = filtered.map(mapTransportExportRow);
    const sheet = XLSX.utils.aoa_to_sheet([[...TRANSPORT_EXPORT_HEADERS], ...values]);
    sheet["!cols"] = TRANSPORT_EXPORT_WIDTHS.map((wch) => ({ wch }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Transportes");
    XLSX.writeFile(
      workbook,
      "transportes-" + (effectiveDate === "all" ? "todos-os-dias" : effectiveDate) + ".xlsx",
    );
    toast.success(filtered.length + " colaborador(es) exportado(s).");
  }

  return (
    <Panel
      title="Transportes de horas extras"
      description="Uma linha por colaborador. Todos os status, exceto cancelados."
      padded={false}
    >
      <div className="grid gap-3 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <Field label="Data da hora extra">
          <DateRecordCalendar
            value={effectiveDate}
            availableDates={availableDates}
            onChange={setSelectedDate}
            allowAll={false}
            disabled={availableDates.length === 0}
          />
        </Field>
        <Field label="Buscar">
          <input
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
            placeholder="Nome, chapa, ID ou ordem…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        <Field label="Transporte">
          <select
            value={transportFilter}
            onChange={(event) => setTransportFilter(event.target.value as "all" | "yes" | "no")}
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
          >
            <option value="all">Todos</option>
            <option value="yes">Sim</option>
            <option value="no">Não</option>
          </select>
        </Field>
        <button
          type="button"
          onClick={exportExcel}
          disabled={filtered.length === 0}
          className="btn-primary min-h-10 w-full justify-center text-[12px] disabled:opacity-50"
        >
          <Download className="h-4 w-4" /> Exportar Excel
        </button>
      </div>

      <div className="border-b border-border bg-muted/30 px-3 py-2 text-[12px] text-muted-foreground">
        {effectiveDate ? formatDate(effectiveDate) : "—"} ·{" "}
        <b className="text-foreground">{totalDay}</b> colaborador(es) registrado(s) ·{" "}
        <b className="text-foreground">{transportDay}</b> precisam de transporte
      </div>

      {loading ? (
        <div className="p-6 text-[12px] text-muted-foreground">Carregando…</div>
      ) : filtered.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<Bus className="h-4 w-4" />}
            title="Nenhum colaborador com os filtros atuais"
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 p-3 md:hidden">
            {paginatedTransportRows.map((row) => (
              <article
                key={row.id}
                className="min-w-0 rounded-lg border border-border bg-card p-3 text-[12px]"
              >
                <div className="font-semibold">{row.employee_name}</div>
                <div className="mt-0.5 break-words text-[11px] text-muted-foreground">
                  Chapa {row.employee_registration || "—"} · ID {row.employee_external_id || "—"} ·{" "}
                  {row.employee_role}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div>
                    <b>Entrada:</b> {row.entry_time || "—"}
                  </div>
                  <div>
                    <b>Saída:</b> {row.departure_time}
                  </div>
                </div>
                <div className="mt-1 break-words">
                  <b>Ordem:</b> {row.order_number || "—"}
                </div>
                <div className="mt-1 break-words">
                  <b>Serviço:</b> {row.service_description}
                </div>
                <div className="mt-1 break-words">
                  <b>Solicitante:</b> {row.requester_name || row.requester_email}
                </div>
                <div className="mt-1"><b>Lançado em:</b> {formatDateTime(row.created_at)}</div>
                <div className="mt-1">
                  <b>Transporte:</b> {row.needs_transport ? "Sim" : "Não"}
                </div>
                <div className="mt-1">
                  <b>Status:</b> {formatOvertimeStatus(row.status)}
                </div>
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-[1300px] w-full text-[12px]">
              <thead className="border-b border-border bg-muted text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  {[
                    "Data",
                    "Chapa",
                    "ID",
                    "Nome",
                    "Função",
                    "Entrada",
                    "Saída",
                    "Ordem",
                    "Serviço",
                    "Solicitante",
                    "Lançado em",
                    "Transporte",
                    "Status",
                  ].map((header) => (
                    <th key={header} className="px-3 py-2 text-left font-semibold">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {paginatedTransportRows.map((row) => (
                  <tr key={row.id} className="row-zebra align-top">
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(row.overtime_date)}</td>
                    <td className="px-3 py-2">{row.employee_registration || "—"}</td>
                    <td className="px-3 py-2">{row.employee_external_id || "—"}</td>
                    <td className="px-3 py-2">{row.employee_name}</td>
                    <td className="px-3 py-2">{row.employee_role}</td>
                    <td className="whitespace-nowrap px-3 py-2">{row.entry_time || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{row.departure_time}</td>
                    <td className="px-3 py-2">{row.order_number || "—"}</td>
                    <td className="max-w-[280px] px-3 py-2">{row.service_description}</td>
                    <td className="px-3 py-2">{row.requester_name || row.requester_email}</td>
                    <td className="whitespace-nowrap px-3 py-2">{formatDateTime(row.created_at)}</td>
                    <td className="px-3 py-2 font-medium">{row.needs_transport ? "Sim" : "Não"}</td>
                    <td className="px-3 py-2">{formatOvertimeStatus(row.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls
            page={currentPage}
            pageCount={pageCount}
            total={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </Panel>
  );
}

/* ---------- My Requests ---------- */

function OvertimePtCell({row,onFill}:{row:DisplayOvertimeRow;onFill?:(row:OvertimeRow)=>void}) {
 const values=new Set((row.groupMembers??[row]).map((member)=>member.pt_number?.trim()||""));
 if(values.size>1) return <span className="text-xs text-muted-foreground">PTs distintas / pendentes</span>;
 if(row.pt_number?.trim()) return <span className="break-words">{row.pt_number}</span>;
 if(!canCompleteOvertimePt(row)) return <span className="text-muted-foreground">—</span>;
 return <span className="inline-flex flex-wrap items-center gap-2">
  <span className={cn("rounded border px-2 py-1 text-xs font-semibold", onFill ? "border-red-200 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200" : "border-warning/50 bg-warning/10 text-warning-foreground")}>PT pendente</span>
  {onFill && <button type="button" className="inline-flex min-h-8 items-center rounded-md border border-green-300 bg-green-100 px-3 py-1 text-xs font-medium text-green-900 transition hover:bg-green-200 dark:border-green-800 dark:bg-green-950 dark:text-green-200 dark:hover:bg-green-900" onClick={()=>onFill(row)}>Informar Nº PT</button>}
 </span>;
}

function CompleteOvertimePtModal({row,onClose,onSaved}:{row:OvertimeRow;onClose:()=>void;onSaved:()=>void}) {
 const call=useServerFn(completeOvertimePt);
 const qc=useQueryClient();
 const [pt,setPt]=useState("");
 const [applyBatch,setApplyBatch]=useState(false);
 const [saving,setSaving]=useState(false);
 async function save(event:React.FormEvent) {
  event.preventDefault(); if(saving||!pt.trim())return;
  if(!/^(?:\d{8}|NA|ATRE)$/.test(pt.trim().toUpperCase())) return toast.error("Nº PT deve conter 8 dígitos, NA ou ATRE.");
  setSaving(true);
  try {
   const result=await call({data:{id:row.id,expectedVersion:row.version,ptNumber:pt.trim().toUpperCase(),applyBatch}});
   if(!result.ok) {
    toast.error(result.error||"Não foi possível informar a PT.");
    if(result.conflict) { await qc.invalidateQueries({queryKey:["overtime-requests"]});onClose(); }
    return;
   }
   await qc.invalidateQueries({predicate:(query)=>String(query.queryKey[0]).startsWith("overtime")});
   toast.success(`Nº PT informado em ${result.count??1} registro(s). A decisão de aprovação foi mantida.`);
   onSaved();
  } catch { toast.error("Não foi possível salvar a PT. Confira a conexão e tente novamente."); }
  finally {setSaving(false);}
 }
 return <Modal title="Informar Nº PT" onClose={()=>{if(!saving)onClose();}}
  description={`Solicitação #${row.request_number} · ${formatDate(row.overtime_date)} · ${row.employee_name}`}>
  <form onSubmit={save} className="space-y-4">
   <Field label="Nº PT" required>
    <input autoFocus required maxLength={8} pattern="([0-9]{8}|[Nn][Aa]|[Aa][Tt][Rr][Ee])" value={pt} onChange={(event)=>{const value=event.target.value.toUpperCase();if(/^(?:[0-9]{0,8}|N|NA|A|AT|ATR|ATRE)$/.test(value))setPt(value);}} className="input-base" placeholder="Nº da PT, NA ou ATRE" />
    <p className="mt-1 text-xs text-muted-foreground">Se for oficina, preencha NA. Apenas a PT será complementada, sem alterar a aprovação, horários ou demais dados.</p>
   </Field>
   {row.batch_id && <label className="flex items-start gap-2 text-xs">
    <input type="checkbox" checked={applyBatch} onChange={(event)=>setApplyBatch(event.target.checked)} />
    Aplicar também aos outros colaboradores desta mesma solicitação que ainda estão sem PT. PTs já preenchidas não serão substituídas.
   </label>}
   <div className="flex justify-end gap-2">
    <button type="button" disabled={saving} onClick={onClose} className="btn-secondary">Cancelar</button>
    <button type="submit" disabled={saving||!pt.trim()} className="btn-primary">{saving?"Salvando…":"Salvar Nº PT"}</button>
   </div>
  </form>
 </Modal>;
}

function MyRequests({
  rows,
  onCancel,
  onEdit,
  onDelete,
  onFilteredRowsChange,
}: {
  rows: OvertimeRow[];
  onCancel: (r: OvertimeRow) => void;
  onEdit: (r: OvertimeRow) => void;
  onDelete: (r: OvertimeRow) => void;
  onFilteredRowsChange: (rows: OvertimeRow[]) => void;
}) {
  const [ptTarget, setPtTarget] = useState<OvertimeRow | null>(null);
  const [onlyMissingPt, setOnlyMissingPt] = useState(false);
  const missingPt = useMemo(() => rows.filter(canCompleteOvertimePt), [rows]);
  const [selectedDate, setSelectedDate] = useState(() => toIsoDate(new Date()));
  const availableDates = useMemo(() => {
    return [...new Set(rows.map((row) => row.overtime_date))].sort((a, b) => b.localeCompare(a));
  }, [rows]);
  const filteredRows = useMemo(
    () => rows.filter((row) => (!selectedDate || row.overtime_date === selectedDate) && (!onlyMissingPt || canCompleteOvertimePt(row))),
    [rows, selectedDate, onlyMissingPt],
  );

  useEffect(() => onFilteredRowsChange(filteredRows), [filteredRows, onFilteredRowsChange]);

  if (rows.length === 0) {
    return (
      <Panel padded={false}>
        <div className="p-6">
          <EmptyState
            icon={<Timer className="h-4 w-4" />}
            title="Nenhuma solicitação"
            description="Clique em Nova solicitação para começar."
          />
        </div>
      </Panel>
    );
  }
  return (
    <>
    <Panel title="Minhas solicitações" padded={false}>
      {missingPt.length > 0 && <div className="m-3 rounded-md border border-red-200 bg-red-100 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200" role="status">
        <b>{missingPt.length} registro(s) com PT pendente</b>, incluindo dias anteriores. Você pode informar mesmo após a aprovação.
        <button type="button" className="btn-outline ml-2 text-xs" onClick={() => { setSelectedDate(""); setOnlyMissingPt(true); }}>Ver solicitações sem PT</button>
      </div>}
      <div className="border-b border-border p-3">
        <label className="mb-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={onlyMissingPt} onChange={(event) => setOnlyMissingPt(event.target.checked)} /> Somente PT pendente
        </label>
        <Field label="Filtrar por data">
          <DateRecordCalendar
            value={selectedDate || "all"}
            availableDates={availableDates}
            onChange={(date) => setSelectedDate(date === "all" ? "" : date)}
            className="sm:max-w-xs"
          />
        </Field>
      </div>
      {filteredRows.length === 0 ? (
        <div className="p-6">
          <EmptyState icon={<Timer className="h-4 w-4" />} title="Nenhuma solicitação nesta data" />
        </div>
      ) : (
        <RequestsTable
          rows={filteredRows}
          showRequester={false}
          onFillPt={setPtTarget}
          onCancel={onCancel}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      )}
    </Panel>
    {ptTarget && <CompleteOvertimePtModal row={ptTarget} onClose={() => setPtTarget(null)} onSaved={() => setPtTarget(null)} />}
    </>
  );
}

/* ---------- Approval Queue ---------- */
function ApprovalQueue({
  rows,
  selectedDate,
  onSelectedDateChange,
  onFilteredRowsChange,
  onDecided,
}: {
  rows: OvertimeRow[];
  selectedDate: string;
  onSelectedDateChange: (date: string) => void;
  onFilteredRowsChange: (rows: OvertimeRow[]) => void;
  onDecided: () => void;
}) {
  const [status, setStatus] = useState<"all" | OvertimeRow["status"]>("pending");
  const [q, setQ] = useState("");
  const [decideRow, setDecideRow] = useState<{
    row: OvertimeRow;
    decision: "approved" | "rejected";
  } | null>(null);
  const groupedRows = useMemo(() => {
    const groups = new Map<string, OvertimeRow[]>();
    rows.forEach((row) => {
      const key = row.batch_id || row.id;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    });
    return [...groups.values()].map((members) => {
      const representative = members.find((member) => member.status === "pending") ?? members[0];
      const status: OvertimeRow["status"] = members.some((member) => member.status === "pending")
        ? "pending"
        : members.every((member) => member.status === "approved")
          ? "approved"
          : members.some((member) => member.status === "rejected")
            ? "rejected"
            : "cancelled";
      return {
        ...representative,
        request_number: Math.min(...members.map((member) => member.request_number)),
        employee_name:
          members.length === 1 ? members[0].employee_name : `${members.length} colaboradores`,
        employee_registration: `${members.length} colaborador(es)`,
        employee_role:
          members.length === 1
            ? members[0].employee_role
            : `${new Set(members.map((member) => member.employee_role)).size} função(ões)`,
        groupMembers: [...members].sort((a, b) =>
          a.employee_name.localeCompare(b.employee_name, "pt-BR"),
        ),
        status,
      };
    });
  }, [rows]);
  const availableDates = useMemo(() => {
    return [...new Set(groupedRows.map((row) => row.overtime_date))].sort((a, b) =>
      b.localeCompare(a),
    );
  }, [groupedRows]);

  const filtered = useMemo(() => {
    return groupedRows.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (selectedDate && r.overtime_date !== selectedDate) return false;
      if (q) {
        const t = q.toLowerCase();
        const team = (r.groupMembers ?? [])
          .map(
            (member) =>
              `${member.employee_name} ${member.employee_registration} ${member.employee_role}`,
          )
          .join(" ");
        const hay =
          `${r.employee_name} ${r.employee_registration} ${team} ${r.requester_name} ${r.order_number ?? ""} ${r.service_description}`.toLowerCase();
        if (!hay.includes(t)) return false;
      }
      return true;
    });
  }, [groupedRows, status, selectedDate, q]);
  const filteredCollaborators = useMemo(
    () => filtered.flatMap((row) => row.groupMembers ?? [row]),
    [filtered],
  );

  useEffect(
    () => onFilteredRowsChange(filteredCollaborators),
    [filteredCollaborators, onFilteredRowsChange],
  );

  return (
    <>
      <Panel padded={false}>
        <div className="grid min-w-0 grid-cols-1 gap-3 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Buscar">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Colaborador, matrícula, ordem…"
                className="input-base block min-w-0 w-full max-w-full pl-7 text-[12px]"
              />
            </div>
          </Field>
          <Field label="Status">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as any)}
              className="input-base block min-w-0 w-full max-w-full text-[12px]"
            >
              <option value="all">Todos</option>
              <option value="pending">Pendentes</option>
              <option value="approved">Aprovadas</option>
              <option value="rejected">Reprovadas</option>
              <option value="cancelled">Canceladas</option>
            </select>
          </Field>
          <Field label="Data da hora extra">
            <DateRecordCalendar
              value={selectedDate || "all"}
              availableDates={availableDates}
              onChange={(date) => onSelectedDateChange(date === "all" ? "" : date)}
            />
          </Field>
        </div>
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={<ListChecks className="h-4 w-4" />} title="Nenhuma solicitação" />
          </div>
        ) : (
          <RequestsTable
            rows={filtered}
            showRequester
            groupedTeamView
            onApprove={(row) => setDecideRow({ row, decision: "approved" })}
            onReject={(row) => setDecideRow({ row, decision: "rejected" })}
          />
        )}
      </Panel>

      {decideRow && (
        <DecideModal
          row={decideRow.row}
          decision={decideRow.decision}
          onClose={() => setDecideRow(null)}
          onDone={() => {
            setDecideRow(null);
            onDecided();
          }}
        />
      )}
    </>
  );
}

function PaginationControls({
  page,
  pageCount,
  total,
  pageSize = 30,
  onPageChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
}) {
  if (total <= pageSize) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-muted/20 px-3 py-3 text-[12px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <span>
        Página {page} de {pageCount} · {total} registro(s) · até {pageSize} por página
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 1}
          className="btn-secondary min-h-9 px-3 text-[12px] disabled:opacity-50"
        >
          Anterior
        </button>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page === pageCount}
          className="btn-secondary min-h-9 px-3 text-[12px] disabled:opacity-50"
        >
          Próxima
        </button>
      </div>
    </div>
  );
}

/* ---------- Table ---------- */
function RequestsTable({
  rows,
  showRequester,
  onApprove,
  onReject,
  onCancel,
  onEdit,
  onDelete,
  onFillPt,
  groupedTeamView = false,
}: {
  rows: DisplayOvertimeRow[];
  showRequester: boolean;
  onApprove?: (r: OvertimeRow) => void;
  onReject?: (r: OvertimeRow) => void;
  onCancel?: (r: OvertimeRow) => void;
  onEdit?: (r: OvertimeRow) => void;
  onDelete?: (r: OvertimeRow) => void;
  onFillPt?: (r: OvertimeRow) => void;
  groupedTeamView?: boolean;
}) {
  const pageSize = 30;
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginatedRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [rows]);

  return (
    <>
      <div className="grid gap-3 p-3 md:hidden">
        {paginatedRows.map((r) => (
          <article
            key={r.id}
            className="min-w-0 rounded-lg border border-border bg-card p-3 shadow-sm"
          >
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <div className="min-w-0 break-words text-[11px] font-semibold leading-4 text-muted-foreground">
                  <span className="inline-block">#{r.request_number}</span> ·{" "}
                  <span className="inline-block">{formatDate(r.overtime_date)}</span>
                </div>
                {!groupedTeamView && (
                  <h3 className="break-words text-sm font-semibold">{r.employee_name}</h3>
                )}
                {!groupedTeamView && (
                  <p className="break-words text-[11px] text-muted-foreground">
                    {r.employee_registration} · {r.employee_role}
                  </p>
                )}
                {groupedTeamView && (
                  <p className="text-[12px] font-medium text-foreground">
                    {r.groupMembers?.length ?? 1} colaborador(es)
                  </p>
                )}
              </div>
              <span className="max-w-full shrink-0">
                <OvertimeStatus status={r.status} />
              </span>
            </div>
            <div className="mt-2"><span className="text-xs text-muted-foreground">Nº PT: </span><OvertimePtCell row={r} onFill={onFillPt} /></div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[12px]">
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">Ordem</dt>
                <dd className="break-words font-medium">{r.order_number || "—"}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">
                  Entrada / Saída / Lanche
                </dt>
                <dd>
                  {r.entry_time || "—"} · {r.departure_time} · Lanche:{" "}
                  {r.needs_snack ? "Sim" : "Não"}
                </dd>
              </div>
              {!groupedTeamView && (
                <div>
                  <dt className="text-[10px] uppercase text-muted-foreground">Transporte</dt>
                  <dd>{r.needs_transport ? "Sim" : "Não"}</dd>
                </div>
              )}
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">Origem</dt>
                <dd>{r.source_type === "scale_change" ? "Mudança de Escala" : "Manual"}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[10px] uppercase text-muted-foreground">Serviço</dt>
                <dd className="break-words">{r.service_description}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[10px] uppercase text-muted-foreground">Justificativa</dt>
                <dd className="break-words">{r.justification}</dd>
              </div>
              {showRequester && (
                <div className="col-span-2">
                  <dt className="text-[10px] uppercase text-muted-foreground">Solicitante</dt>
                  <dd className="break-words">{r.requester_name || r.requester_email}</dd>
                </div>
              )}
              {r.decided_at && (
                <div className="col-span-2">
                  <dt className="text-[10px] uppercase text-muted-foreground">Decisão</dt>
                  <dd className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {r.decided_by_name} · {formatDateTime(r.decided_at)}
                    {r.manager_comment ? ` · ${r.manager_comment}` : ""}
                  </dd>
                </div>
              )}
            </dl>
            {groupedTeamView && r.groupMembers && r.groupMembers.length > 0 && (
              <div className="mt-3 overflow-hidden rounded-md border border-border">
                <div className="border-b border-border bg-muted/50 px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Equipe desta solicitação
                </div>
                <div className="max-h-64 divide-y divide-border overflow-y-auto">
                  {r.groupMembers.map((member) => (
                    <div key={member.id} className="px-2.5 py-2 text-[11px]">
                      <div className="min-w-0">
                        <div className="tabular text-muted-foreground">
                          Matrícula {member.employee_registration || "—"}
                        </div>
                        <div className="break-words font-semibold">{member.employee_name}</div>
                        <div className="mt-0.5 break-words text-muted-foreground">
                          {member.employee_role}
                        </div>
                        <div className="mt-0.5 text-muted-foreground">
                          Transporte: {member.needs_transport ? "Sim" : "Não"}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {r.status === "pending" &&
              (onApprove ||
                onReject ||
                onEdit ||
                onDelete ||
                (onCancel && r.source_type !== "scale_change")) && (
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3">
                  {onApprove && (
                    <button
                      onClick={() => onApprove(r)}
                      className="btn-success min-h-10 justify-center text-[12px]"
                    >
                      Aprovar
                    </button>
                  )}
                  {onReject && (
                    <button
                      onClick={() => onReject(r)}
                      className="min-h-10 rounded-md border border-destructive/40 bg-destructive/10 px-3 text-[12px] font-medium text-destructive"
                    >
                      Reprovar
                    </button>
                  )}
                  {onCancel && r.source_type !== "scale_change" && (
                    <button
                      onClick={() => onCancel(r)}
                      className="col-span-2 min-h-10 rounded-md border border-border bg-card px-3 text-[12px] font-medium"
                    >
                      Cancelar
                    </button>
                  )}
                  {onEdit && r.source_type === "manual" && (
                    <button
                      onClick={() => onEdit(r)}
                      className="min-h-10 rounded-md border border-border bg-card px-3 text-[12px] font-medium hover:bg-muted"
                    >
                      Editar
                    </button>
                  )}
                  {onDelete && r.source_type === "manual" && (
                    <button
                      onClick={() => onDelete(r)}
                      className="min-h-10 rounded-md border border-destructive/40 bg-destructive/10 px-3 text-[12px] font-medium text-destructive hover:bg-destructive/15"
                    >
                      Excluir
                    </button>
                  )}
                </div>
              )}
          </article>
        ))}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="min-w-[1180px] w-full text-[12px]">
          <thead className="border-b border-border bg-muted text-[10px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">#</th>
              <th className="px-3 py-2 text-left font-semibold">Data</th>
              {!groupedTeamView && (
                <th className="px-3 py-2 text-left font-semibold">Colaborador</th>
              )}
              {!groupedTeamView && <th className="px-3 py-2 text-left font-semibold">Matrícula</th>}
              {!groupedTeamView && <th className="px-3 py-2 text-left font-semibold">Função</th>}
              <th className="px-3 py-2 text-left font-semibold">Ordem</th>
              <th className="px-3 py-2 text-left font-semibold">Nº PT</th>
              <th className="px-3 py-2 text-left font-semibold">Serviço</th>
              <th className="px-3 py-2 text-left font-semibold">Entrada</th>
              <th className="px-3 py-2 text-left font-semibold">Saída</th>
              <th className="px-3 py-2 text-left font-semibold">Lanche</th>
              <th className="px-3 py-2 text-left font-semibold">Origem</th>
              {showRequester && <th className="px-3 py-2 text-left font-semibold">Solicitante</th>}
              <th className="px-3 py-2 text-left font-semibold">Status</th>
              <th className="px-3 py-2 text-left font-semibold">Decisão</th>
              <th className="px-3 py-2 text-right font-semibold">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {paginatedRows.map((r) => (
              <Fragment key={r.id}>
                <tr className="row-zebra align-top">
                  <td className="px-3 py-2 tabular font-medium">#{r.request_number}</td>
                  <td className="px-3 py-2 tabular whitespace-nowrap">
                    {formatDate(r.overtime_date)}
                  </td>
                  {!groupedTeamView && <td className="px-3 py-2">{r.employee_name}</td>}
                  {!groupedTeamView && (
                    <td className="px-3 py-2 tabular">{r.employee_registration}</td>
                  )}
                  {!groupedTeamView && <td className="px-3 py-2">{r.employee_role}</td>}
                  <td className="px-3 py-2 tabular">
                    {r.order_number || <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-3 py-2"><OvertimePtCell row={r} onFill={onFillPt} /></td>
                  <td className="px-3 py-2 max-w-[240px]">
                    <div className="line-clamp-2">{r.service_description}</div>
                  </td>
                  <td className="px-3 py-2 tabular whitespace-nowrap">{r.entry_time || "—"}</td>
                  <td className="px-3 py-2 tabular whitespace-nowrap">{r.departure_time}</td>
                  <td className="px-3 py-2">{r.needs_snack ? "Sim" : "Não"}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.source_type === "scale_change" ? "Mudança de Escala" : "Manual"}
                  </td>
                  {showRequester && (
                    <td className="px-3 py-2">{r.requester_name || r.requester_email}</td>
                  )}
                  <td className="px-3 py-2">
                    <OvertimeStatus status={r.status} />
                  </td>
                  <td className="px-3 py-2 text-[11px]">
                    {r.decided_at ? (
                      <>
                        <div className="font-medium">{r.decided_by_name}</div>
                        <div className="text-muted-foreground">{formatDateTime(r.decided_at)}</div>
                        {r.manager_comment && (
                          <div className="mt-1 max-w-[240px] text-muted-foreground">
                            "{r.manager_comment}"
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      {onApprove && r.status === "pending" && (
                        <button
                          onClick={() => onApprove(r)}
                          className="btn-success py-1 text-[11px]"
                        >
                          Aprovar
                        </button>
                      )}
                      {onReject && r.status === "pending" && (
                        <button
                          onClick={() => onReject(r)}
                          className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/15"
                        >
                          Reprovar
                        </button>
                      )}
                      {onCancel && r.status === "pending" && r.source_type !== "scale_change" && (
                        <button
                          onClick={() => onCancel(r)}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
                        >
                          Cancelar
                        </button>
                      )}
                      {onEdit && r.status === "pending" && r.source_type === "manual" && (
                        <button
                          onClick={() => onEdit(r)}
                          className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-muted"
                        >
                          <Pencil className="h-3 w-3" /> Editar
                        </button>
                      )}
                      {onDelete && r.status === "pending" && r.source_type === "manual" && (
                        <button
                          onClick={() => onDelete(r)}
                          className="inline-flex items-center gap-1 rounded border border-destructive/40 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3 w-3" /> Excluir
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {groupedTeamView && r.groupMembers && r.groupMembers.length > 0 && (
                  <tr key={`${r.id}-team`} className="border-t-0 bg-muted/20">
                    <td
                      colSpan={
                        groupedTeamView ? (showRequester ? 13 : 12) : showRequester ? 15 : 14
                      }
                      className="px-3 pb-3 pt-0"
                    >
                      <div className="overflow-hidden rounded-md border border-border bg-card">
                        <div className="border-b border-primary/20 bg-primary/[0.06] px-3 py-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                            <div className="min-w-0">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">
                                Equipe vinculada à solicitação #{r.request_number}
                              </p>
                              <p className="mt-0.5 break-words text-[12px] font-semibold text-foreground">
                                {r.order_number ? `${r.order_number} · ` : ""}
                                {r.service_description || "Serviço não informado"}
                              </p>
                            </div>
                            <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                              <p>
                                {formatDate(r.overtime_date)} · {r.entry_time || "—"} às{" "}
                                {r.departure_time}
                              </p>
                              <p className="font-medium text-foreground">
                                {r.groupMembers.length}{" "}
                                {r.groupMembers.length === 1 ? "colaborador" : "colaboradores"}
                              </p>
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-[minmax(110px,0.7fr)_minmax(220px,1.3fr)_minmax(200px,1fr)_minmax(110px,0.5fr)] gap-3 border-b border-border bg-muted/60 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          <span>Matrícula</span>
                          <span>Colaborador</span>
                          <span>Função</span>
                          <span>Transporte</span>
                        </div>
                        <div className="max-h-[360px] divide-y divide-border overflow-y-auto">
                          {r.groupMembers.map((member) => (
                            <div
                              key={member.id}
                              className="grid grid-cols-[minmax(110px,0.7fr)_minmax(220px,1.3fr)_minmax(200px,1fr)_minmax(110px,0.5fr)] gap-3 px-3 py-2.5 text-[12px]"
                            >
                              <span className="tabular">{member.employee_registration || "—"}</span>
                              <span className="font-medium">{member.employee_name}</span>
                              <span>{member.employee_role}</span>
                              <span>{member.needs_transport ? "Sim" : "Não"}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <PaginationControls
        page={currentPage}
        pageCount={pageCount}
        total={rows.length}
        pageSize={pageSize}
        onPageChange={setPage}
      />
    </>
  );
}

function OvertimeStatus({ status }: { status: OvertimeRow["status"] }) {
  const map: Record<OvertimeRow["status"], { label: string; cls: string }> = {
    pending: { label: "Pendente", cls: "border-warning/40 bg-warning/15 text-warning-foreground" },
    approved: { label: "Aprovada", cls: "border-success/40 bg-success/10 text-success" },
    rejected: {
      label: "Reprovada",
      cls: "border-destructive/40 bg-destructive/10 text-destructive",
    },
    cancelled: { label: "Cancelada", cls: "border-border bg-muted text-muted-foreground" },
  };
  const s = map[status];
  return <span className={cn("status-pill", s.cls)}>{s.label}</span>;
}

/* ---------- Employee Management ---------- */
async function downloadEmployeeTemplate() {
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.aoa_to_sheet([[...EMPLOYEE_TEMPLATE_HEADERS]]);
  worksheet["!cols"] = [
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
    { wch: 38 },
    { wch: 28 },
    { wch: 42 },
    { wch: 24 },
    { wch: 22 },
    { wch: 20 },
    { wch: 24 },
    { wch: 16 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Colaboradores");
  XLSX.writeFile(workbook, "modelo_importacao_colaboradores.xlsx");
}

async function exportEmployees(rows: EmployeeRow[]) {
  const XLSX = await import("xlsx");
  const values = rows.map((employee) => [
    employee.badge,
    employee.employee_id,
    formatDate(employee.admission_date),
    employee.full_name,
    employee.job_title,
    employee.address || "",
    employee.neighborhood || "",
    employee.city || "",
    employee.phone || "",
    employee.message_contact || "",
    employee.transport_line || "",
    employee.is_active ? "Ativo" : "Inativo",
  ]);
  const worksheet = XLSX.utils.aoa_to_sheet([[...EMPLOYEE_TEMPLATE_HEADERS, "Status"], ...values]);
  worksheet["!cols"] = [16, 16, 20, 38, 28, 42, 24, 22, 20, 24, 16, 14].map((wch) => ({ wch }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Colaboradores");
  XLSX.writeFile(workbook, "colaboradores.xlsx");
  toast.success(`${rows.length} colaborador(es) exportado(s).`);
}

function EmployeeManagement({ readOnly = false }: { readOnly?: boolean }) {
  const { session } = Route.useRouteContext();
  const pageSize = 30;
  const qc = useQueryClient();
  const toggleActive = useServerFn(setEmployeeActive);
  const removeEmployee = useServerFn(deleteEmployee);
  const [search, setSearch] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [changingId, setChangingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EmployeeRow | null>(null);
  const [deleting, setDeleting] = useState<EmployeeRow | null>(null);
  const [page, setPage] = useState(1);
  const employees = useQuery({
    queryKey: ["employees", session.userId, session.worksiteId],
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => loadEmployees(false, session.worksiteId, signal),
  });
  const filtered = useMemo(
    () => filterEmployees(employees.data ?? [], search),
    [employees.data, search],
  );
  const totalEmployees = employees.data?.length ?? 0;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginatedEmployees = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [search]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  async function changeStatus(employee: EmployeeRow) {
    setChangingId(employee.id);
    try {
      const res = await toggleActive({ data: { id: employee.id, active: !employee.is_active } });
      if (!res.ok) return toast.error(res.error);
      toast.success(employee.is_active ? "Colaborador inativado." : "Colaborador reativado.");
      qc.invalidateQueries({ queryKey: ["employees"] });
      qc.invalidateQueries({ queryKey: ["active-employees"] });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível alterar o colaborador.",
      );
    } finally {
      setChangingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setChangingId(deleting.id);
    try {
      const res = await removeEmployee({ data: { id: deleting.id } });
      if (!res.ok) return toast.error(res.error);
      toast.success("Colaborador excluído do cadastro. Histórico preservado.");
      setDeleting(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["employees"] }),
        qc.invalidateQueries({ queryKey: ["active-employees"] }),
      ]);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível excluir o colaborador.",
      );
    } finally {
      setChangingId(null);
    }
  }

  return (
    <Panel title="Cadastro de colaboradores" padded={false}>
      <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-xl sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              className="input-base pl-7 text-[12px]"
              placeholder="Buscar por nome, chapa, ID ou função…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="shrink-0 text-[11px] text-muted-foreground">
            Total: <span className="font-semibold text-foreground">{totalEmployees}</span>{" "}
            colaboradores
            {search && ` · ${filtered.length} encontrados`}
          </div>
        </div>
        {!readOnly && (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <button
              type="button"
              disabled={!employees.data?.length}
              onClick={() => void exportEmployees(employees.data ?? [])}
              className="min-h-10 w-full justify-center rounded border border-border px-3 text-[12px] hover:bg-muted disabled:opacity-50 sm:w-auto"
            >
              <span className="flex items-center justify-center gap-1.5">
                <Download className="h-3.5 w-3.5" /> Exportar Excel
              </span>
            </button>
            <button
              type="button"
              onClick={downloadEmployeeTemplate}
              className="min-h-10 w-full justify-center rounded border border-border px-3 text-[12px] hover:bg-muted sm:w-auto"
            >
              <span className="flex items-center justify-center gap-1.5">
                <Download className="h-3.5 w-3.5" /> Baixar modelo
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="btn-primary min-h-10 w-full justify-center text-[12px] sm:w-auto"
            >
              <Upload className="h-3.5 w-3.5" /> Importar / atualizar lista
            </button>
          </div>
        )}
      </div>
      {employees.isLoading ? (
        <div className="p-6 text-center text-[12px] text-muted-foreground">
          Carregando colaboradores…
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<Users className="h-4 w-4" />}
            title="Nenhum colaborador"
            description="Importe a lista para disponibilizá-la nas solicitações."
          />
        </div>
      ) : (
        <>
          <div className="divide-y divide-border md:hidden">
            {paginatedEmployees.map((employee) => (
              <div key={employee.id} className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold">{employee.full_name}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      Chapa {employee.badge} · ID {employee.employee_id}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "rounded px-2 py-1 text-[10px] font-medium",
                      employee.is_active
                        ? "bg-success/10 text-success"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {employee.is_active ? "Ativo" : "Inativo"}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground">Admissão</span>
                    <div>{formatDate(employee.admission_date)}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Função</span>
                    <div className="truncate">{employee.job_title}</div>
                  </div>
                </div>
                <div className="mt-2 space-y-1 rounded bg-muted/30 p-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground">Telefone: </span>
                    {employee.phone || "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Contato (recado): </span>
                    {employee.message_contact || "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Endereço: </span>
                    {[employee.address, employee.neighborhood, employee.city]
                      .filter(Boolean)
                      .join(" - ") || "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Linha: </span>
                    {employee.transport_line || "—"}
                  </div>
                </div>
                {!readOnly && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setEditing(employee)}
                      className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded border border-border text-[11px] hover:bg-muted"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </button>
                    <button
                      disabled={changingId === employee.id}
                      onClick={() => changeStatus(employee)}
                      className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded border border-border text-[11px] hover:bg-muted disabled:opacity-60"
                    >
                      {employee.is_active ? (
                        <UserX className="h-3.5 w-3.5" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5" />
                      )}
                      {employee.is_active ? "Inativar" : "Reativar"}
                    </button>
                    <button
                      disabled={changingId === employee.id}
                      onClick={() => setDeleting(employee)}
                      className="flex min-h-9 items-center justify-center gap-1 rounded border border-destructive/40 text-[11px] text-destructive hover:bg-destructive/10 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Excluir
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="hidden max-h-[65vh] overflow-auto md:block">
            <table className="w-full min-w-[1460px] text-left text-[12px]">
              <thead className="sticky top-0 z-20 border-b border-border bg-muted text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Chapa</th>
                  <th className="px-3 py-2">ID</th>
                  <th className="px-3 py-2">Admissão</th>
                  <th className="px-3 py-2">Nome</th>
                  <th className="px-3 py-2">Função</th>
                  <th className="px-3 py-2">Telefone</th>
                  <th className="px-3 py-2">Contato (recado)</th>
                  <th className="px-3 py-2">Endereço</th>
                  <th className="px-3 py-2">Linha</th>
                  <th className="px-3 py-2">Status</th>
                  {!readOnly && (
                    <th className="sticky right-0 z-30 bg-muted px-3 py-2 text-right">Ação</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paginatedEmployees.map((employee) => (
                  <tr key={employee.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2 tabular">{employee.badge}</td>
                    <td className="px-3 py-2 tabular">{employee.employee_id}</td>
                    <td className="px-3 py-2">{formatDate(employee.admission_date)}</td>
                    <td className="px-3 py-2 font-medium">{employee.full_name}</td>
                    <td className="px-3 py-2">{employee.job_title}</td>
                    <td className="px-3 py-2">{employee.phone || "—"}</td>
                    <td className="px-3 py-2">{employee.message_contact || "—"}</td>
                    <td className="max-w-[360px] px-3 py-2">
                      {[employee.address, employee.neighborhood, employee.city]
                        .filter(Boolean)
                        .join(" - ") || "—"}
                    </td>
                    <td className="px-3 py-2">{employee.transport_line || "—"}</td>
                    <td className="px-3 py-2">{employee.is_active ? "Ativo" : "Inativo"}</td>
                    {!readOnly && (
                      <td className="sticky right-0 bg-card px-3 py-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setEditing(employee)}
                            className="flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-muted"
                          >
                            <Pencil className="h-3 w-3" /> Editar
                          </button>
                          <button
                            disabled={changingId === employee.id}
                            onClick={() => changeStatus(employee)}
                            className="rounded border border-border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-60"
                          >
                            {employee.is_active ? "Inativar" : "Reativar"}
                          </button>
                          <button
                            disabled={changingId === employee.id}
                            onClick={() => setDeleting(employee)}
                            className="flex items-center gap-1 rounded border border-destructive/40 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10 disabled:opacity-60"
                          >
                            <Trash2 className="h-3 w-3" /> Excluir
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pageCount > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-[11px]">
              <span className="text-muted-foreground">
                Página {currentPage} de {pageCount} · até {pageSize} por página
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  className="rounded border border-border px-3 py-1.5 hover:bg-muted disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={currentPage === pageCount}
                  onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                  className="rounded border border-border px-3 py-1.5 hover:bg-muted disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {showImport && (
        <BulkEmployeeModal
          onClose={() => setShowImport(false)}
          onSaved={() => {
            setShowImport(false);
            qc.invalidateQueries({ queryKey: ["employees"] });
            qc.invalidateQueries({ queryKey: ["active-employees"] });
          }}
        />
      )}
      {editing && (
        <EditEmployeeModal
          employee={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            qc.invalidateQueries({ queryKey: ["employees"] });
            qc.invalidateQueries({ queryKey: ["active-employees"] });
          }}
        />
      )}
      {deleting && (
        <Modal
          title="Excluir colaborador"
          description={deleting.full_name}
          onClose={() => changingId !== deleting.id && setDeleting(null)}
          footer={
            <>
              <button
                type="button"
                disabled={changingId === deleting.id}
                onClick={() => setDeleting(null)}
                className="rounded border border-border px-3 py-2 text-[12px] hover:bg-muted disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={changingId === deleting.id}
                onClick={confirmDelete}
                className="rounded bg-destructive px-3 py-2 text-[12px] font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60"
              >
                {changingId === deleting.id ? "Excluindo…" : "Excluir do cadastro"}
              </button>
            </>
          }
        >
          <p className="text-[12px] text-muted-foreground">
            O colaborador sairá desta lista e não poderá ser incluído em novas solicitações.
            O histórico de hora extra, mudança de escala, aprovações e relatórios será preservado.
            Uma nova importação da mesma chapa poderá reativar o cadastro, mantendo os vínculos.
          </p>
        </Modal>
      )}
    </Panel>
  );
}

function EditEmployeeModal({
  employee,
  onClose,
  onSaved,
}: {
  employee: EmployeeRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const call = useServerFn(updateEmployee);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    badge: employee.badge.startsWith("__missing_badge__:") ? "" : employee.badge,
    employee_id: employee.employee_id.startsWith("__missing_employee_id__:")
      ? ""
      : employee.employee_id,
    admission_date: employee.admission_date?.slice(0, 10) ?? "",
    full_name: employee.full_name,
    job_title: employee.job_title,
    phone: employee.phone ?? "",
    message_contact: employee.message_contact ?? "",
    address: employee.address ?? "",
    neighborhood: employee.neighborhood ?? "",
    city: employee.city ?? "",
    transport_line: employee.transport_line ?? "",
  });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  async function save() {
    if (!form.full_name.trim() || !form.job_title.trim())
      return toast.error("Nome e função são obrigatórios.");
    if (!form.badge.trim() && !form.employee_id.trim())
      return toast.error("Informe a Chapa ou o ID.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.admission_date))
      return toast.error("Informe uma data de admissão válida.");
    setSaving(true);
    try {
      const res = await call({ data: { id: employee.id, ...form } });
      if (!res.ok) return toast.error(res.error);
      toast.success("Colaborador atualizado.");
      onSaved();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível salvar o colaborador.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Editar colaborador"
      description={employee.full_name}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button
            onClick={onClose}
            className="rounded border border-border px-3 py-1.5 text-[12px] hover:bg-muted"
          >
            Cancelar
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="btn-primary text-[12px] disabled:opacity-60"
          >
            {saving ? "Salvando…" : "Salvar alterações"}
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome completo" required>
          <input
            className="input-base text-[12px]"
            value={form.full_name}
            onChange={set("full_name")}
          />
        </Field>
        <Field label="Função" required>
          <input
            className="input-base text-[12px]"
            value={form.job_title}
            onChange={set("job_title")}
          />
        </Field>
        <Field label="Chapa">
          <input className="input-base text-[12px]" value={form.badge} onChange={set("badge")} />
        </Field>
        <Field label="ID">
          <input
            className="input-base text-[12px]"
            value={form.employee_id}
            onChange={set("employee_id")}
          />
        </Field>
        <Field label="Admissão" required>
          <input
            type="date"
            className="input-base text-[12px]"
            value={form.admission_date}
            onChange={set("admission_date")}
          />
        </Field>
        <Field label="Telefone">
          <input className="input-base text-[12px]" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field label="Contato (recado)">
          <input
            className="input-base text-[12px]"
            value={form.message_contact}
            onChange={set("message_contact")}
          />
        </Field>
        <Field label="Linha de transporte">
          <input
            className="input-base text-[12px]"
            value={form.transport_line}
            onChange={set("transport_line")}
          />
        </Field>
        <Field label="Endereço">
          <input
            className="input-base text-[12px]"
            value={form.address}
            onChange={set("address")}
          />
        </Field>
        <Field label="Bairro">
          <input
            className="input-base text-[12px]"
            value={form.neighborhood}
            onChange={set("neighborhood")}
          />
        </Field>
        <Field label="Cidade">
          <input className="input-base text-[12px]" value={form.city} onChange={set("city")} />
        </Field>
      </div>
    </Modal>
  );
}

function formatEmployeeSpreadsheetDate(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const day = String(value.getUTCDate()).padStart(2, "0");
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    return `${day}/${month}/${value.getUTCFullYear()}`;
  }
  const numericValue =
    typeof value === "number"
      ? value
      : /^\d+(?:\.\d+)?$/.test(String(value).trim())
        ? Number(value)
        : null;
  if (numericValue !== null && numericValue > 0) {
    const parsed = new Date(Date.UTC(1899, 11, 30) + Math.round(numericValue * 86_400_000));
    if (!Number.isNaN(parsed.getTime())) {
      return `${String(parsed.getUTCDate()).padStart(2, "0")}/${String(parsed.getUTCMonth() + 1).padStart(2, "0")}/${parsed.getUTCFullYear()}`;
    }
  }
  const clean = String(value ?? "").trim();
  const normalized = normalizeEmployeeDate(clean);
  if (!normalized) return clean;
  const [year, month, day] = normalized.split("-");
  return `${day}/${month}/${year}`;
}

function BulkEmployeeModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const call = useServerFn(upsertEmployees);
  const [raw, setRaw] = useState("");
  const [saving, setSaving] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const parsed = useMemo(() => parseEmployeeImportText(raw), [raw]);
  async function importSpreadsheet(file?: File) {
    if (!file) return;
    setReadingFile(true);
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) throw new Error("A planilha não possui nenhuma aba.");
      const worksheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: "",
        raw: true,
      });
      if (!rows.length) throw new Error("A planilha está vazia.");
      const receivedHeaders = rows[0]
        .slice(0, EMPLOYEE_TEMPLATE_HEADERS.length)
        .map((value) => String(value).trim());
      const validHeaders = EMPLOYEE_TEMPLATE_HEADERS.every(
        (header, index) => receivedHeaders[index] === header,
      );
      if (!validHeaders) {
        throw new Error(
          `Cabeçalhos inválidos. Use exatamente: ${EMPLOYEE_TEMPLATE_HEADERS.join(", ")}.`,
        );
      }
      const employeeRows = rows
        .slice(1)
        .map((row) =>
          row
            .slice(0, EMPLOYEE_TEMPLATE_HEADERS.length)
            .map((value, index) =>
              index === 2 ? formatEmployeeSpreadsheetDate(value) : String(value ?? "").trim(),
            ),
        )
        .filter((row) => row.some(Boolean));
      if (!employeeRows.length) throw new Error("A planilha não possui colaboradores preenchidos.");
      setRaw(
        [Array.from(EMPLOYEE_TEMPLATE_HEADERS), ...employeeRows]
          .map((row) => row.join("\t"))
          .join("\n"),
      );
      toast.success(`${employeeRows.length} colaborador(es) carregado(s) da planilha.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível ler a planilha.");
    } finally {
      setReadingFile(false);
    }
  }

  async function save() {
    if (!parsed.records.length)
      return toast.error("Importe ou cole ao menos um colaborador válido.");
    if (parsed.errors.length) return toast.error("Corrija as linhas inválidas antes de salvar.");
    setSaving(true);
    try {
      const res = await call({ data: { employees: parsed.records } });
      if (!res.ok) return toast.error(res.error);
      toast.success(`${res.count} colaborador(es) atualizado(s).`);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível atualizar a lista.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal onClose={onClose} title="Importar / atualizar colaboradores" size="lg">
      <div className="rounded border border-primary/20 bg-primary/5 p-3 text-[12px]">
        <b>Como usar:</b> copie as linhas do Excel e cole abaixo, nesta ordem:{" "}
        <b>Chapa, ID, Data de Admissão, Nome, Função</b>. A data aceita dd/mm/aaaa ou aaaa-mm-dd.
        Chapas existentes serão atualizadas e reativadas.
      </div>
      <div className="mt-3 rounded border border-border p-3">
        <label
          className={cn(
            "flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded border border-border px-3 text-[12px] hover:bg-muted sm:w-fit",
            readingFile && "pointer-events-none opacity-60",
          )}
        >
          <Upload className="h-3.5 w-3.5" />
          {readingFile ? "Lendo planilha…" : "Selecionar planilha preenchida"}
          <input
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            disabled={readingFile || saving}
            onChange={async (event) => {
              await importSpreadsheet(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Aceita arquivos .xlsx ou .xls gerados pelo botão Baixar modelo. Os cabeçalhos e a ordem
          são validados antes da importação.
        </p>
      </div>
      <div className="mt-3 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        ou cole os dados abaixo
      </div>
      <textarea
        rows={10}
        className="input-base mt-2 min-h-56 font-mono text-[12px]"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        placeholder={
          "Chapa\tID\tData de Admissão\tNome\tFunção\tEndereço\tBairro\tCidade\tTelefone\tContato (recado)\tLinha\n1234\t9876\t15/01/2024\tMaria da Silva\tEletricista\tRua A, 100\tCentro\tSão Luís\t(98) 99999-9999\t(98) 98888-8888\tL-01"
        }
      />
      <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
        <span className="rounded bg-success/10 px-2 py-1 text-success">
          {parsed.records.length} linha(s) válida(s)
        </span>
        {parsed.errors.length > 0 && (
          <span className="rounded bg-destructive/10 px-2 py-1 text-destructive">
            {parsed.errors.length} erro(s)
          </span>
        )}
      </div>
      {parsed.errors.length > 0 && (
        <div className="mt-2 max-h-24 overflow-auto rounded border border-destructive/20 bg-destructive/5 p-2 text-[11px] text-destructive">
          {parsed.errors.slice(0, 20).map((error) => (
            <div key={error}>{error}</div>
          ))}
        </div>
      )}
      {parsed.records.length > 0 && (
        <div className="mt-3 max-h-40 overflow-auto rounded border border-border">
          <table className="w-full min-w-[650px] text-left text-[11px]">
            <thead className="sticky top-0 bg-muted">
              <tr>
                <th className="p-2">Chapa</th>
                <th className="p-2">ID</th>
                <th className="p-2">Admissão</th>
                <th className="p-2">Nome</th>
                <th className="p-2">Função</th>
              </tr>
            </thead>
            <tbody>
              {parsed.records.slice(0, 100).map((employee, index) => (
                <tr key={`${employee.badge}-${index}`} className="border-t border-border">
                  <td className="p-2">{employee.badge}</td>
                  <td className="p-2">{employee.employee_id}</td>
                  <td className="p-2">{formatDate(employee.admission_date)}</td>
                  <td className="p-2">{employee.full_name}</td>
                  <td className="p-2">{employee.job_title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          onClick={onClose}
          disabled={saving}
          className="min-h-10 w-full rounded border border-border px-3 text-[12px] hover:bg-muted sm:w-auto"
        >
          Cancelar
        </button>
        <button
          onClick={save}
          disabled={saving || !parsed.records.length || parsed.errors.length > 0}
          className="btn-primary min-h-10 w-full justify-center text-[12px] disabled:opacity-60 sm:w-auto"
        >
          {saving ? "Salvando…" : `Salvar ${parsed.records.length} colaborador(es)`}
        </button>
      </div>
    </Modal>
  );
}

/* ---------- Edit / delete overtime request ---------- */
function EditOvertimeRequestModal({
  row,
  onClose,
  onSaved,
}: {
  row: OvertimeRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const call = useServerFn(updateOvertimeRequest);
  const { session } = Route.useRouteContext();
  const editRoles = session.roles.length ? session.roles : session.role ? [session.role] : [];
  const canEditScaleDetails = editRoles.includes("measurement_control") || editRoles.includes("admin");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    pt_number: row.pt_number ?? "",
    overtime_date: row.overtime_date,
    entry_time: row.entry_time ?? "",
    departure_time: row.departure_time,
    needs_snack: row.needs_snack,
    needs_transport: row.needs_transport,
    order_number: row.order_number ?? "",
    service_description: row.service_description,
    justification: row.justification,
  });

  async function save() {
    if (
      !form.overtime_date ||
      !form.departure_time ||
      !form.service_description.trim() ||
      !form.justification.trim()
    ) {
      return toast.error("Preencha data, saída, serviço e justificativa.");
    }
    setSaving(true);
    try {
      const result = await call({
        data: {
          id: row.id,
          expectedVersion: row.version,
          pt_number: form.pt_number.trim() || null,
          overtime_date: form.overtime_date,
          entry_time: form.entry_time || null,
          departure_time: form.departure_time,
          needs_snack: form.needs_snack,
          needs_transport: form.needs_transport,
          order_number: row.source_type === "scale_change" && !canEditScaleDetails ? null : form.order_number.trim() || null,
          service_description: form.service_description.trim(),
          justification: form.justification.trim(),
        },
      });
      if (!result.ok) return toast.error(result.error);
      toast.success("Solicitação atualizada.");
      onSaved();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível atualizar a solicitação.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (row.source_type === "scale_change") return (
    <Modal title={canEditScaleDetails ? "Editar informações · Mudança de Escala" : "Editar Nº PT · Mudança de Escala"} onClose={onClose} closeOnBackdropClick={false}>
      <p className="mb-3 text-xs text-muted-foreground">{canEditScaleDetails ? "Edite ordem, PT, serviço e justificativa. Datas, horários, transporte, lanche e aprovação serão preservados." : "Somente a PT será alterada. Dados da escala e aprovação serão preservados."}</p>
      {canEditScaleDetails && <Field label="Número da ordem"><input inputMode="numeric" maxLength={10} pattern="[0-9]{10}" className="input-base mb-3" value={form.order_number} onChange={e=>setForm(v=>({...v,order_number:e.target.value.replace(/[^0-9]/g,"").slice(0,10)}))}/></Field>}
      <Field label="Nº PT"><input className="input-base" maxLength={8} value={form.pt_number} onChange={e=>{const value=e.target.value.toUpperCase();if(/^(?:[0-9]{0,8}|N|NA|A|AT|ATR|ATRE)$/.test(value))setForm(v=>({...v,pt_number:value}));}} /></Field>
      {canEditScaleDetails && <div className="mt-3 space-y-3"><Field label="Serviço / atividade" required><textarea className="input-base w-full" rows={3} maxLength={1000} value={form.service_description} onChange={e=>setForm(v=>({...v,service_description:e.target.value}))}/></Field><Field label="Justificativa" required><textarea className="input-base w-full" rows={3} maxLength={1000} value={form.justification} onChange={e=>setForm(v=>({...v,justification:e.target.value}))}/></Field></div>}
      <button className="btn-primary mt-3" disabled={saving} onClick={save}>{saving?"Salvando…":canEditScaleDetails?"Salvar alterações":"Salvar PT"}</button>
    </Modal>
  );
  return (
    <Modal
      title="Editar solicitação"
      description={`${row.employee_name} · solicitação #${row.request_number}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="btn-secondary min-h-10 px-4 text-[12px]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="btn-primary min-h-10 px-4 text-[12px] disabled:opacity-60"
          >
            {saving ? "Salvando…" : "Salvar alterações"}
          </button>
        </>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Data" required>
          <input
            type="date"
            value={form.overtime_date}
            onChange={(e) => setForm((v) => ({ ...v, overtime_date: e.target.value }))}
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
          />
        </Field>
        <Field label="Número da ordem">
          <input
            inputMode="numeric" maxLength={10} pattern="[0-9]{10}" value={form.order_number}
            onChange={(e) => setForm((v) => ({ ...v, order_number: e.target.value.replace(/[^0-9]/g, "").slice(0, 10) }))}
            className="input-base w-full text-[12px]"
          />
        </Field>
        <Field label="Nº PT">
          <input value={form.pt_number} maxLength={8} onChange={(e) => setForm((v) => ({ ...v, pt_number: /^(?:[0-9]{0,8}|N|NA|A|AT|ATR|ATRE)$/.test(e.target.value.toUpperCase()) ? e.target.value.toUpperCase() : v.pt_number }))} className="input-base w-full text-[12px]" />
          <p className="mt-1 text-[11px] text-muted-foreground">Se for oficina, preencha NA.</p>
        </Field>
        <Field label="Horário de entrada">
          <input
            type="time"
            value={form.entry_time}
            onChange={(e) => setForm((v) => ({ ...v, entry_time: e.target.value }))}
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
          />
        </Field>
        <Field label="Horário de saída" required>
          <input
            type="time"
            value={form.departure_time}
            onChange={(e) => setForm((v) => ({ ...v, departure_time: e.target.value }))}
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Serviço / atividade" required>
            <textarea
              rows={3}
              value={form.service_description}
              onChange={(e) => setForm((v) => ({ ...v, service_description: e.target.value }))}
              className="input-base w-full resize-y text-[12px]"
            />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Justificativa" required>
            <textarea
              rows={3}
              value={form.justification}
              onChange={(e) => setForm((v) => ({ ...v, justification: e.target.value }))}
              className="input-base w-full resize-y text-[12px]"
            />
          </Field>
        </div>
        <label className="flex min-h-10 items-center gap-2 rounded border border-border px-3 text-[12px]">
          <input
            type="checkbox"
            checked={form.needs_snack}
            onChange={(e) => setForm((v) => ({ ...v, needs_snack: e.target.checked }))}
            className="h-4 w-4 accent-primary"
          />{" "}
          Precisa de lanche
        </label>
        <label className="flex min-h-10 items-center gap-2 rounded border border-border px-3 text-[12px]">
          <input
            type="checkbox"
            checked={form.needs_transport}
            onChange={(e) => setForm((v) => ({ ...v, needs_transport: e.target.checked }))}
            className="h-4 w-4 accent-primary"
          />{" "}
          Precisa de transporte
        </label>
      </div>
    </Modal>
  );
}

function DeleteOvertimeRequestModal({
  row,
  onClose,
  onDeleted,
}: {
  row: OvertimeRow;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const call = useServerFn(deleteOvertimeRequest);
  const [deleting, setDeleting] = useState(false);
  async function remove() {
    setDeleting(true);
    try {
      const result = await call({ data: { id: row.id, expectedVersion: row.version } });
      if (!result.ok) return toast.error(result.error);
      toast.success("Solicitação excluída.");
      onDeleted();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível excluir a solicitação.",
      );
    } finally {
      setDeleting(false);
    }
  }
  return (
    <Modal
      title="Excluir solicitação"
      description={`${row.employee_name} · solicitação #${row.request_number}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="btn-secondary min-h-10 px-4 text-[12px]"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={deleting}
            className="min-h-10 rounded bg-destructive px-4 text-[12px] font-medium text-destructive-foreground disabled:opacity-60"
          >
            {deleting ? "Excluindo…" : "Excluir definitivamente"}
          </button>
        </>
      }
    >
      <p className="text-[12px] text-muted-foreground">
        Esta ação remove apenas este colaborador da solicitação e não pode ser desfeita.
      </p>
    </Modal>
  );
}

/* ---------- New Request Modal ---------- */
function NewRequestModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { session } = Route.useRouteContext();
  const draftStorageKey = overtimeDraftKey(session.userId, session.worksiteId);
  const [draftPersistenceUnavailable, setDraftPersistenceUnavailable] = useState(false);
  const call = useServerFn(createOvertimeRequest);
  const [saving, setSaving] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [transportEmployeeIds, setTransportEmployeeIds] = useState<string[]>([]);
  const draftLoaded = useRef(false);
  const departureTimeOptions = [
    "16:30",
    "16:54",
    "18:30",
    "19:30",
    "20:00",
    "20:30",
    "04:30",
    "05:30",
    "06:30",
    "07:30",
  ];
  const entryTimeOptions = ["17:18", ...departureTimeOptions];
  const [form, setForm] = useState({
    activity_id: null as string | null,
    week_id: null as string | null,
    order_number: "",
    pt_number: "",
    service_description: "",
    overtime_date: toIsoDate(new Date()),
    entry_time: "",
    departure_time: "18:30",
    needs_snack: false,
    justification: "",
  });
  const [customEntryTime, setCustomEntryTime] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    try {
      const savedDraft = readOvertimeDraft(draftStorageKey);
      if (savedDraft) {
        const parsed = JSON.parse(savedDraft) as {
          selectedEmployeeIds?: unknown;
          transportEmployeeIds?: unknown;
          form?: Partial<typeof form>;
        };
        if (Array.isArray(parsed.selectedEmployeeIds)) {
          setSelectedEmployeeIds(
            parsed.selectedEmployeeIds.filter((id): id is string => typeof id === "string"),
          );
        }
        if (Array.isArray(parsed.transportEmployeeIds)) {
          setTransportEmployeeIds(
            parsed.transportEmployeeIds.filter((id): id is string => typeof id === "string"),
          );
        }
        if (parsed.form && typeof parsed.form === "object") {
          setForm((current) => restoreOvertimeForm(parsed.form, current));
        }
      }
    } catch {
      removeOvertimeDraft(draftStorageKey);
    } finally {
      draftLoaded.current = true;
    }
  }, []);

  useEffect(() => {
    if (!draftLoaded.current) return;
    const saved = persistOvertimeDraft(
      draftStorageKey,
      {
        selectedEmployeeIds,
        transportEmployeeIds,
        form,
      },
    );
    setDraftPersistenceUnavailable(!saved);
  }, [selectedEmployeeIds, transportEmployeeIds, form]);
  const [dateYear, dateMonth, dateDay] = form.overtime_date.split("-");
  const monthOptions = [
    ["01", "Jan"],
    ["02", "Fev"],
    ["03", "Mar"],
    ["04", "Abr"],
    ["05", "Mai"],
    ["06", "Jun"],
    ["07", "Jul"],
    ["08", "Ago"],
    ["09", "Set"],
    ["10", "Out"],
    ["11", "Nov"],
    ["12", "Dez"],
  ];
  const currentYear = new Date().getFullYear();
  const dateYears = Array.from({ length: 4 }, (_, index) => String(currentYear - 1 + index));
  const dateDays = Array.from(
    { length: new Date(Number(dateYear), Number(dateMonth), 0).getDate() },
    (_, index) => String(index + 1).padStart(2, "0"),
  );

  function setDatePart(part: "year" | "month" | "day", value: string) {
    let year = dateYear;
    let month = dateMonth;
    let day = dateDay;
    if (part === "year") year = value;
    if (part === "month") month = value;
    if (part === "day") day = value;
    const lastDay = new Date(Number(year), Number(month), 0).getDate();
    day = String(Math.min(Number(day), lastDay)).padStart(2, "0");
    setForm((current) => ({ ...current, overtime_date: year + "-" + month + "-" + day }));
  }
  const employees = useQuery({
    queryKey: ["active-employees", session.userId, session.worksiteId],
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => loadEmployees(true, session.worksiteId, signal),
  });
  const selectedEmployees = (employees.data ?? []).filter((employee) =>
    selectedEmployeeIds.includes(employee.id),
  );
  const filteredEmployees = useMemo(() => {
    const term = employeeSearch.trim().toLocaleLowerCase("pt-BR");
    if (term.length < 2) return [];
    return (employees.data ?? [])
      .filter((employee) =>
        [
          employee.full_name,
          employee.badge,
          employee.employee_id,
          employee.job_title,
          employee.address ?? "",
          employee.neighborhood ?? "",
          employee.city ?? "",
          employee.phone ?? "",
          employee.message_contact ?? "",
          employee.transport_line ?? "",
        ].some((value) => value.toLocaleLowerCase("pt-BR").includes(term)),
      )
      .slice(0, 30);
  }, [employees.data, employeeSearch]);

  const [activitySearchTerm,setActivitySearchTerm]=useState(search);
  useEffect(()=>{const timer=setTimeout(()=>setActivitySearchTerm(search),300);return()=>clearTimeout(timer);},[search]);
  const loadActiveWeeks=useServerFn(getVisibleWeeks), searchActivities=useServerFn(searchOvertimeActivities);
  const activeWeek = useQuery({queryKey:["active-week",session.userId,session.worksiteId,"overtime"],queryFn:async({signal})=>(await loadActiveWeeks({signal})).find((week:any)=>week.is_active)??null,retry:false});
  const activities = useQuery({queryKey:["overtime-activity-search",session.userId,session.worksiteId,activeWeek.data?.id,activitySearchTerm],enabled:!!activeWeek.data?.id&&activitySearchTerm.trim().length>=2,
    queryFn:({signal})=>searchActivities({data:{weekId:activeWeek.data!.id,search:activitySearchTerm.slice(0,200)},signal}),retry:false});

  function toggleEmployee(id: string) {
    setSelectedEmployeeIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
    setTransportEmployeeIds((current) => current.filter((item) => item !== id));
  }
  function toggleTransport(id: string) {
    setTransportEmployeeIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }
  function pickActivity(a: {
    id: string;
    week_id: string;
    order_number: string | null;
    description: string;
  }) {
    setForm((f) => ({
      ...f,
      activity_id: a.id,
      week_id: a.week_id,
      order_number: a.order_number ?? "",
      service_description: a.description ?? f.service_description,
    }));
    setSearch("");
  }
  async function submit() {
    if (selectedEmployeeIds.length === 0) return toast.error("Selecione ao menos um colaborador.");
    if (!form.overtime_date || !form.departure_time)
      return toast.error("Informe a data e o horário da hora extra.");
    if (!form.service_description.trim() || !form.justification.trim())
      return toast.error("Descreva o serviço e a justificativa.");
    setSaving(true);
    try {
      const res = await call({
        data: {
          employee_ids: selectedEmployeeIds,
          transport_employee_ids: transportEmployeeIds.filter((id) =>
            selectedEmployeeIds.includes(id),
          ),
          activity_id: form.activity_id,
          week_id: form.week_id,
          order_number: form.order_number.trim() || null,
          pt_number: form.pt_number.trim() || null,
          service_description: form.service_description.trim(),
          overtime_date: form.overtime_date,
          entry_time: form.entry_time || null,
          departure_time: form.departure_time,
          needs_snack: form.needs_snack,
          justification: form.justification.trim(),
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success(`${res.count} solicitação(ões) enviada(s).`);
      removeOvertimeDraft(draftStorageKey);
      onCreated();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível enviar as solicitações.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} title="Nova solicitação de hora extra" size="lg" closeOnBackdropClick={false}>
      {draftPersistenceUnavailable && <p role="status" className="mb-3 text-xs text-warning-foreground">O navegador não permitiu guardar o rascunho. Mantenha esta janela aberta até concluir o envio.</p>}
      <div className="rounded-md border border-border bg-muted/30 p-3">
        <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Colaboradores *
          </span>
          <span className="rounded bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
            {selectedEmployeeIds.length} selecionado(s)
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            className="input-base pl-7 text-[12px]"
            placeholder="Buscar por nome, chapa, ID ou função…"
            value={employeeSearch}
            onChange={(e) => setEmployeeSearch(e.target.value)}
          />
        </div>
        {employees.isLoading && (
          <div className="mt-2 text-[12px] text-muted-foreground">Carregando colaboradores…</div>
        )}
        {employeeSearch.trim().length >= 2 && (
          <div className="mt-2 max-h-48 divide-y divide-border overflow-auto rounded border border-border bg-card">
            {filteredEmployees.map((employee) => {
              const selected = selectedEmployeeIds.includes(employee.id);
              return (
                <button
                  key={employee.id}
                  type="button"
                  onClick={() => toggleEmployee(employee.id)}
                  className={cn(
                    "flex w-full items-start gap-2 p-2 text-left text-[12px] hover:bg-muted",
                    selected && "bg-primary/5",
                  )}
                >
                  <input type="checkbox" readOnly checked={selected} className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <b>{employee.full_name}</b>
                    <span className="block text-[11px] text-muted-foreground">
                      Chapa {employee.badge} · ID {employee.employee_id} · {employee.job_title}
                    </span>
                  </span>
                </button>
              );
            })}
            {filteredEmployees.length === 0 && (
              <div className="p-3 text-[12px] text-muted-foreground">
                Nenhum colaborador ativo encontrado.
              </div>
            )}
          </div>
        )}
        {selectedEmployees.length > 0 && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {selectedEmployees.map((employee) => (
              <div
                key={employee.id}
                className="flex min-w-0 items-start justify-between gap-2 rounded border border-primary/20 bg-primary/5 p-2 text-[12px]"
              >
                <span className="min-w-0">
                  <b className="block truncate">{employee.full_name}</b>
                  <span className="text-[11px] text-muted-foreground">
                    {employee.badge} · {employee.job_title}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={transportEmployeeIds.includes(employee.id)}
                      onChange={() => toggleTransport(employee.id)}
                      className="h-4 w-4 accent-primary"
                    />
                    Transporte
                  </label>
                  <button
                    type="button"
                    onClick={() => toggleEmployee(employee.id)}
                    className="text-[10px] text-muted-foreground hover:text-destructive"
                  >
                    Remover colaborador
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 grid min-w-0 max-w-full grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 max-w-full">
          <Field label="Data da hora extra" required>
            <div className="grid min-w-0 max-w-full grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)] gap-2">
              <select
                aria-label="Dia da hora extra"
                className="input-base min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
                value={dateDay}
                onChange={(e) => setDatePart("day", e.target.value)}
              >
                {dateDays.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
              <select
                aria-label="Mês da hora extra"
                className="input-base min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
                value={dateMonth}
                onChange={(e) => setDatePart("month", e.target.value)}
              >
                {monthOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Ano da hora extra"
                className="input-base min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
                value={dateYear}
                onChange={(e) => setDatePart("year", e.target.value)}
              >
                {dateYears.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          </Field>
        </div>
        <div className="min-w-0 max-w-full">
          <Field label="Horário de entrada (opcional)">
            <p className="mb-1 text-xs text-muted-foreground">Fim da jornada regular de referência nesta data: {workdayReference(form.overtime_date).departure}. Informe o horário real da hora extra.</p>
            <select
              className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
              value={
                customEntryTime
                  ? "__other__"
                  : entryTimeOptions.includes(form.entry_time)
                    ? form.entry_time
                    : ""
              }
              onChange={(e) => {
                const isOther = e.target.value === "__other__";
                setCustomEntryTime(isOther);
                setForm({ ...form, entry_time: isOther ? "" : e.target.value });
              }}
            >
              <option value="">Sem horário de entrada</option>
              {entryTimeOptions.map((time) => (
                <option key={time} value={time}>
                  {time.replace(/^0/, "")}
                </option>
              ))}
              <option value="__other__">Outro horário</option>
            </select>
            {customEntryTime && (
              <input
                type="time"
                aria-label="Outro horário de entrada"
                className="input-base mt-2 block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
                style={{ width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}
                value={form.entry_time}
                onChange={(e) => setForm({ ...form, entry_time: e.target.value })}
              />
            )}
          </Field>
        </div>
        <div className="min-w-0 max-w-full">
          <Field label="Horário de saída" required>
            <select
              className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
              style={{ width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}
              value={
                departureTimeOptions.includes(form.departure_time)
                  ? form.departure_time
                  : "__other__"
              }
              onChange={(e) =>
                setForm({
                  ...form,
                  departure_time: e.target.value === "__other__" ? "" : e.target.value,
                })
              }
            >
              {departureTimeOptions.map((time) => (
                <option key={time} value={time}>
                  {time.replace(/^0/, "")}
                </option>
              ))}
              <option value="__other__">Outro horário</option>
            </select>
            {!departureTimeOptions.includes(form.departure_time) && (
              <input
                type="time"
                aria-label="Outro horário de saída"
                className="input-base mt-2 block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
                style={{ width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}
                value={form.departure_time}
                onChange={(e) => setForm({ ...form, departure_time: e.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Precisa de lanche?">
          <select
            className="input-base block min-w-0 w-full max-w-full text-[16px] sm:text-[12px]"
            value={form.needs_snack ? "1" : "0"}
            onChange={(e) => setForm({ ...form, needs_snack: e.target.value === "1" })}
          >
            <option value="0">Não</option>
            <option value="1">Sim</option>
          </select>
        </Field>
      </div>

      <div className="mt-4 rounded-md border border-border bg-muted/30 p-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Vincular atividade da semana ativa (opcional)
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            className="input-base pl-7 text-[12px]"
            placeholder="Buscar por ordem ou descrição…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {(activeWeek.isError || activities.isError) && <p role="alert" className="mt-2 text-sm text-destructive">Não foi possível consultar as atividades da semana. <button type="button" className="underline" onClick={()=>{void activeWeek.refetch();if(activeWeek.data?.id)void activities.refetch();}}>Tentar novamente</button></p>}
        {activities.data && activities.data.length > 0 && !activities.isError && (
          <div className="mt-2 max-h-40 divide-y divide-border overflow-auto rounded border border-border bg-card">
            {activities.data.map((a: any) => (
              <button
                key={a.id}
                type="button"
                onClick={() => pickActivity(a)}
                className="flex w-full items-start gap-2 p-2 text-left text-[12px] hover:bg-muted"
              >
                <span className="tabular font-medium">{a.order_number || "—"}</span>
                <span className="flex-1 truncate text-muted-foreground">{a.description}</span>
              </button>
            ))}
          </div>
        )}
        {form.activity_id && (
          <div className="mt-2 flex flex-col gap-2 rounded border border-primary/30 bg-primary/5 p-2 text-[12px] sm:flex-row sm:items-center sm:justify-between">
            <span>
              Vinculada: <b className="tabular">{form.order_number}</b>
            </span>
            <button
              type="button"
              onClick={() => setForm({ ...form, activity_id: null, week_id: null })}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              Remover vínculo
            </button>
          </div>
        )}
      </div>

      <div className="mt-3 grid gap-3">
        <Field label="Número da ordem">
          <input
            className="input-base"
            inputMode="numeric" maxLength={10} pattern="[0-9]{10}" value={form.order_number}
            onChange={(e) => setForm({ ...form, order_number: e.target.value.replace(/[^0-9]/g, "").slice(0, 10) })}
            placeholder="Preenchido ao vincular, ou digite manualmente"
          />
        </Field>
        <Field label="Nº PT (opcional)">
          <input className="input-base" maxLength={8} value={form.pt_number}
            onChange={(event) => { const value = event.target.value.toUpperCase(); if (/^(?:[0-9]{0,8}|N|NA|A|AT|ATR|ATRE)$/.test(value)) setForm({ ...form, pt_number: value }); }} placeholder="Nº da PT, NA ou ATRE" />
          <p className="mt-1 text-[11px] text-muted-foreground">Se for oficina, preencha NA. Se ainda não souber a PT, informe depois em Minhas solicitações.</p>
        </Field>
        <Field label="Serviço / atividade" required>
          <textarea
            rows={2}
            className="input-base"
            value={form.service_description}
            onChange={(e) => setForm({ ...form, service_description: e.target.value })}
          />
        </Field>
        <Field label="Justificativa" required>
          <textarea
            rows={3}
            className="input-base"
            value={form.justification}
            onChange={(e) => setForm({ ...form, justification: e.target.value })}
          />
        </Field>
      </div>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          onClick={onClose}
          disabled={saving}
          className="min-h-10 w-full rounded-md border border-border bg-card px-3 py-2 text-[12px] hover:bg-muted disabled:opacity-60 sm:w-auto"
        >
          Cancelar
        </button>
        <button
          onClick={submit}
          disabled={saving || selectedEmployeeIds.length === 0}
          className="btn-primary min-h-10 w-full justify-center text-[12px] disabled:opacity-60 sm:w-auto"
        >
          {saving ? "Enviando…" : `Enviar para ${selectedEmployeeIds.length} colaborador(es)`}
        </button>
      </div>
    </Modal>
  );
}

/* ---------- Decide Modal ---------- */
function DecideModal({
  row,
  decision,
  onClose,
  onDone,
}: {
  row: OvertimeRow;
  decision: "approved" | "rejected";
  onClose: () => void;
  onDone: () => void;
}) {
  const call = useServerFn(decideOvertimeRequest);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const isReject = decision === "rejected";

  async function submit() {
    if (isReject && !comment.trim())
      return toast.error("Comentário é obrigatório para reprovação.");
    if (
      !confirm(
        isReject
          ? `Reprovar solicitação #${row.request_number}?`
          : `Aprovar solicitação #${row.request_number}?`,
      )
    )
      return;
    setSaving(true);
    try {
      const res = await call({
        data: {
          id: row.id,
          expectedVersion: row.version,
          decision,
          comment: comment.trim() || null,
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        if (res.conflict) onDone(); // Refresh stale data; never retry an approval automatically.
        return;
      }
      toast.success(
        res.count > 1
          ? `${res.count} colaboradores ${isReject ? "reprovados" : "aprovados"} em uma única decisão.`
          : isReject
            ? "Solicitação reprovada."
            : "Solicitação aprovada.",
      );
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a decisão.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} title={isReject ? "Reprovar solicitação" : "Aprovar solicitação"}>
      <div className="rounded-md border border-border bg-muted/30 p-3 text-[12px]">
        <div>
          <b>#{row.request_number}</b> · {formatDate(row.overtime_date)}
        </div>
        <div className="mt-1">
          <b>Colaborador:</b> {row.employee_name} · {row.employee_registration} ·{" "}
          {row.employee_role}
        </div>
        <div>
          <b>Ordem:</b> {row.order_number || "—"} · <b>Entrada:</b> {row.entry_time || "—"} ·{" "}
          <b>Saída:</b> {row.departure_time} · <b>Lanche:</b> {row.needs_snack ? "Sim" : "Não"}
        </div>
        <div className="mt-1">
          <b>Serviço:</b> {row.service_description}
        </div>
        <div className="mt-1">
          <b>Justificativa:</b> {row.justification}
        </div>
        <div className="mt-1 text-muted-foreground">
          Solicitado por {row.requester_name || row.requester_email}
        </div>
      </div>
      <div className="mt-3">
        <Field
          label={isReject ? "Comentário (obrigatório)" : "Comentário (opcional)"}
          required={isReject}
        >
          <textarea
            rows={3}
            className="input-base"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
      </div>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          onClick={onClose}
          disabled={saving}
          className="min-h-10 w-full rounded-md border border-border bg-card px-3 py-2 text-[12px] hover:bg-muted disabled:opacity-60 sm:w-auto"
        >
          Cancelar
        </button>
        <button
          onClick={submit}
          disabled={saving}
          className={cn(
            "min-h-10 w-full justify-center sm:w-auto",
            isReject
              ? "inline-flex items-center gap-1 rounded-md bg-destructive px-3 py-2 text-[12px] font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-60"
              : "btn-success text-[12px] disabled:opacity-60",
          )}
        >
          {saving ? "Salvando…" : isReject ? "Confirmar reprovação" : "Confirmar aprovação"}
        </button>
      </div>
    </Modal>
  );
}
import {workdayReference} from '@/lib/workday-reference';
