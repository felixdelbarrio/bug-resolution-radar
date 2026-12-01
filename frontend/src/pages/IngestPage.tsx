import { useEffect, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from "@tanstack/react-query";
import { useOutletContext } from "react-router-dom";
import {
  fetchJson,
  type IngestProgressPayload,
  normalizeSettingsPayload,
  postJson,
  putJson,
  type IngestLastRunPayload,
  type IngestOverviewPayload,
  type IngestResult,
  type SettingsPayload,
  type WorkspaceSource
} from "../lib/api";
import { cn } from "../lib/cn";
import { DataTransferPanel } from "../components/DataTransferPanel";
import type { ShellContextValue } from "../components/AppShell";

type Connector = "jira" | "helix" | "finalist_lookup";
type IngestTab = Connector | "export";

const INGEST_TABS: IngestTab[] = [
  "jira",
  "helix",
  "finalist_lookup",
  "export"
];

function activeProgressPolling(query: { state: { data: unknown } }) {
  const progress = query.state.data as IngestProgressPayload | undefined;
  if (!progress?.active) return false;
  return (progress.elapsedSeconds ?? 0) < 30 ? 1500 : 5000;
}

function ingestTabLabel(tab: IngestTab): string {
  if (tab === "jira") return "Jira";
  if (tab === "helix") return "Helix";
  if (tab === "finalist_lookup") return "Buscar estados finalistas";
  return "Exportar";
}

type ConnectorFeedback = {
  title: string;
  result?: IngestResult;
  error?: string;
};

const CONNECTOR_COPY: Record<
  Connector,
  {
    title: string;
    selectionLabel: string;
    configuredLabel: string;
    testLabel: string;
    runLabel: string;
    lastRunTitle: string;
    helpText: string;
    canTest: boolean;
    columns: Array<{ key: keyof WorkspaceSource; label: string }>;
  }
> = {
  jira: {
    title: "Fuentes Jira a ingestar",
    selectionLabel: "Seleccionadas para ingesta Jira",
    configuredLabel: "Fuentes Jira configuradas",
    testLabel: "Test Jira",
    runLabel: "Reingestar Jira",
    lastRunTitle: "Última ingesta (Jira)",
    helpText:
      "Por defecto todas marcadas. Este selector se guarda automáticamente en la configuración.",
    canTest: true,
    columns: [
      { key: "country", label: "country" },
      { key: "alias", label: "alias" },
      { key: "jql", label: "jql" }
    ]
  },
  helix: {
    title: "Fuentes Helix a ingestar",
    selectionLabel: "Seleccionadas para ingesta Helix",
    configuredLabel: "Fuentes Helix configuradas",
    testLabel: "Test Helix",
    runLabel: "Reingestar Helix",
    lastRunTitle: "Última ingesta (Helix)",
    helpText:
      "Por defecto todas marcadas. Este selector se guarda automáticamente en la configuración.",
    canTest: true,
    columns: [
      { key: "country", label: "country" },
      { key: "alias", label: "alias" },
      { key: "owner_support_company", label: "Owner Support Company" },
      { key: "service_origin_n1", label: "Servicio Origen N1" },
      { key: "service_origin_n2", label: "Servicio Origen N2" }
    ]
  },
  finalist_lookup: {
    title: "Buscar estados finalistas del país",
    selectionLabel: "Fuentes Jira usadas para extraer INC",
    configuredLabel: "Fuentes Jira configuradas",
    testLabel: "",
    runLabel: "Buscar estados finalistas",
    lastRunTitle: "Último lookup Helix ad hoc",
    helpText:
      "Consulta por ARSQL las INC encontradas en Jira y omite las que ya constan como Closed/Resolved en el histórico ad hoc.",
    canTest: false,
    columns: [
      { key: "country", label: "country" },
      { key: "alias", label: "alias" },
      { key: "jql", label: "jql" }
    ]
  }
};

function JsonBlock({ payload }: { payload: IngestLastRunPayload }) {
  return (
    <pre className="ingest-json-block">
      <code>{JSON.stringify(payload, null, 2)}</code>
    </pre>
  );
}

function FeedbackPanel({ feedback }: { feedback?: ConnectorFeedback }) {
  if (!feedback) {
    return null;
  }
  if (feedback.error) {
    return (
      <section className="inline-notice page-stack">
        <strong>{feedback.title}</strong>
        <p className="inline-caption">{feedback.error}</p>
      </section>
    );
  }
  if (!feedback.result) {
    return null;
  }
  return (
    <section className="inline-notice page-stack">
      <strong>{feedback.result.summary}</strong>
      <ul className="signal-list">
        {feedback.result.messages.map((item) => (
          <li
            key={`${feedback.title}-${item.message}`}
            className={item.ok ? "ingest-feedback-ok" : "ingest-feedback-error"}
          >
            {item.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LiveProgressPanel({
  connector,
  progress
}: {
  connector: Connector;
  progress?: IngestProgressPayload;
}) {
  if (!progress || progress.runId <= 0 || progress.state === "idle") {
    return null;
  }
  const completed = Math.max(0, Number(progress.completedSources || 0));
  const total = Math.max(0, Number(progress.totalSources || 0));
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const elapsedSeconds = Math.max(0, Number(progress.elapsedSeconds || 0));
  const maxRunSeconds = Math.max(0, Number(progress.maxRunSeconds || 0));
  const currentSourceIndex = Math.max(0, Number(progress.currentSourceIndex || 0));
  const currentSourceLabel = String(progress.currentSourceLabel || "").trim();

  return (
    <section
      className={cn(
        "inline-notice",
        "page-stack",
        "ingest-live-panel",
        progress.active && "ingest-live-panel-active"
      )}
    >
      <div className="ingest-live-head">
        <strong>
          {connector === "jira"
            ? "Jira"
            : connector === "helix"
              ? "Helix"
              : "Buscar estados finalistas"} · ejecución #{progress.runId}
        </strong>
        <span className={cn("ingest-state-pill", `ingest-state-${progress.state}`)}>
          {progress.state}
        </span>
      </div>
      <div className="ingest-progress-meta">
        <span>
          Progreso {completed}/{total} · {pct}%
        </span>
        <span>
          {maxRunSeconds > 0
            ? `Tiempo ${elapsedSeconds}s / ${maxRunSeconds}s`
            : `Tiempo ${elapsedSeconds}s`}
        </span>
      </div>
      <div
        className="ingest-progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`Progreso ${connector}`}
      >
        <div className="ingest-progress-bar" style={{ width: `${Math.max(pct, progress.active ? 8 : 0)}%` }} />
      </div>
      {currentSourceLabel ? (
        <div className="ingest-current-source">
          <span className="ingest-pulse-dot" />
          <strong>{currentSourceLabel}</strong>
          {total > 0 ? (
            <span className="inline-caption">
              fuente {Math.max(1, currentSourceIndex)}/{total}
            </span>
          ) : null}
        </div>
      ) : null}
      {progress.summary ? <p className="inline-caption">{progress.summary}</p> : null}
      <ul className="signal-list">
        {progress.messages.slice(-6).map((item, index) => (
          <li
            key={`${progress.runId}-${index}-${item.message}`}
            className={item.ok ? "ingest-feedback-ok" : "ingest-feedback-error"}
          >
            {item.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

function IngestSourceTable({
  connector,
  sources,
  selectedSourceIds,
  disabled,
  onToggle
}: {
  connector: Connector;
  sources: WorkspaceSource[];
  selectedSourceIds: string[];
  disabled: boolean;
  onToggle: (sourceId: string) => void;
}) {
  const copy = CONNECTOR_COPY[connector];
  const gridTemplateColumns =
    connector === "helix"
      ? "96px minmax(110px,0.7fr) minmax(180px,1fr) minmax(170px,0.9fr) minmax(220px,1.3fr) minmax(240px,1.5fr)"
      : connector === "jira"
      ? "96px minmax(110px,0.85fr) minmax(180px,1fr) minmax(260px,1.8fr)"
      : "96px minmax(110px,0.85fr) minmax(180px,1fr) minmax(260px,1.8fr)";
  if (sources.length === 0) {
    return <p className="issue-list-empty">Sin orígenes configurados.</p>;
  }

  return (
    <div className="ingest-source-table" role="table" aria-label={copy.title}>
      <div className="ingest-source-head" role="row" style={{ gridTemplateColumns }}>
        <span className="ingest-source-checkbox-head">Ingestar</span>
        {copy.columns.map((column) => (
          <span key={String(column.key)}>{column.label}</span>
        ))}
      </div>
      {sources.map((source) => {
        const checked = selectedSourceIds.includes(source.source_id);
        return (
          <label
            key={source.source_id}
            className={cn(
              "ingest-source-row",
              checked && "ingest-source-row-selected"
            )}
            role="row"
            style={{ gridTemplateColumns }}
          >
            <span className="ingest-source-check">
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => onToggle(source.source_id)}
              />
            </span>
            {copy.columns.map((column) => (
              <span
                key={`${source.source_id}-${String(column.key)}`}
                className={`ingest-source-cell ingest-source-cell-${String(column.key)}`}
                title={String(source[column.key] ?? "").trim()}
              >
                {String(source[column.key] ?? "").trim() || "—"}
              </span>
            ))}
          </label>
        );
      })}
    </div>
  );
}

export function IngestPage() {
  const queryClient = useQueryClient();
  const { workspace, workspaceReady, dashboardState } = useOutletContext<ShellContextValue>();
  const commonQueryOptions = {
    staleTime: 45_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    placeholderData: keepPreviousData
  } as const;
  const [activeTab, setActiveTab] = useState<IngestTab>("jira");
  const [jiraSelection, setJiraSelection] = useState<string[]>([]);
  const [helixSelection, setHelixSelection] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<Partial<Record<Connector, ConnectorFeedback>>>({});
  const [lastHandledRunByConnector, setLastHandledRunByConnector] = useState<
    Partial<Record<Connector, number>>
  >({});

  const settings = useQuery({
    queryKey: ["settings-ingest"],
    queryFn: async () =>
      normalizeSettingsPayload(await fetchJson<SettingsPayload>("/api/settings")),
    ...commonQueryOptions
  });

  const overview = useQuery({
    queryKey: ["ingest-overview"],
    queryFn: () => fetchJson<IngestOverviewPayload>("/api/ingest/overview"),
    ...commonQueryOptions
  });

  const jiraProgress = useQuery({
    queryKey: ["ingest-progress", "jira"],
    queryFn: () => fetchJson<IngestProgressPayload>("/api/ingest/jira/progress"),
    refetchInterval: activeProgressPolling
  });
  const helixProgress = useQuery({
    queryKey: ["ingest-progress", "helix"],
    queryFn: () => fetchJson<IngestProgressPayload>("/api/ingest/helix/progress"),
    refetchInterval: activeProgressPolling
  });
  const finalistLookupProgress = useQuery({
    queryKey: ["ingest-progress", "finalist_lookup"],
    queryFn: () => fetchJson<IngestProgressPayload>("/api/ingest/finalist-lookup/progress"),
    refetchInterval: activeProgressPolling
  });

  useEffect(() => {
    if (!overview.data) {
      return;
    }
    setJiraSelection(overview.data.jira.selectedSourceIds);
    setHelixSelection(overview.data.helix.selectedSourceIds);
  }, [overview.data]);

  async function invalidateRadarData() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["bootstrap-shell"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-trend-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-intelligence"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-issues"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-kanban"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-note-keys"] }),
      queryClient.invalidateQueries({ queryKey: ["settings"] }),
      queryClient.invalidateQueries({ queryKey: ["settings-ingest"] }),
      queryClient.invalidateQueries({ queryKey: ["ingest-overview"] }),
      queryClient.invalidateQueries({ queryKey: ["ingest-progress", "jira"] }),
      queryClient.invalidateQueries({ queryKey: ["ingest-progress", "helix"] }),
      queryClient.invalidateQueries({ queryKey: ["ingest-progress", "finalist_lookup"] })
    ]);
  }

  const jiraSelectionMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      putJson<IngestOverviewPayload>("/api/ingest/jira/selection", { sourceIds }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["ingest-overview"], payload);
      setJiraSelection(payload.jira.selectedSourceIds);
      void queryClient.invalidateQueries({ queryKey: ["settings-ingest"] });
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        jira: {
          title: "No se pudo guardar la selección Jira",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const helixSelectionMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      putJson<IngestOverviewPayload>("/api/ingest/helix/selection", { sourceIds }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["ingest-overview"], payload);
      setHelixSelection(payload.helix.selectedSourceIds);
      void queryClient.invalidateQueries({ queryKey: ["settings-ingest"] });
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        helix: {
          title: "No se pudo guardar la selección Helix",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const jiraTestMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      postJson<IngestResult>("/api/ingest/jira/test", { sourceIds }),
    onSuccess: (result) => {
      setFeedback((current) => ({
        ...current,
        jira: {
          title: "Resultado test Jira",
          result
        }
      }));
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        jira: {
          title: "Resultado test Jira",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const helixTestMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      postJson<IngestResult>("/api/ingest/helix/test", { sourceIds }),
    onSuccess: (result) => {
      setFeedback((current) => ({
        ...current,
        helix: {
          title: "Resultado test Helix",
          result
        }
      }));
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        helix: {
          title: "Resultado test Helix",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const jiraIngestStartMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      postJson<IngestProgressPayload>("/api/ingest/jira/start", { sourceIds }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["ingest-progress", "jira"], payload);
      if (!payload.started) {
        setFeedback((current) => ({
          ...current,
          jira: {
            title: "Reingesta Jira",
            error: "Ya existe una ingesta Jira en curso."
          }
        }));
      }
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        jira: {
          title: "Reingesta Jira",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const helixIngestStartMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      postJson<IngestProgressPayload>("/api/ingest/helix/start", { sourceIds }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["ingest-progress", "helix"], payload);
      if (!payload.started) {
        setFeedback((current) => ({
          ...current,
          helix: {
            title: "Reingesta Helix",
            error: "Ya existe una ingesta Helix en curso."
          }
        }));
      }
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        helix: {
          title: "Reingesta Helix",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  const finalistLookupStartMutation = useMutation({
    mutationFn: (sourceIds: string[]) =>
      postJson<IngestProgressPayload>("/api/ingest/finalist-lookup/start", { sourceIds }),
    onSuccess: (payload) => {
      queryClient.setQueryData(["ingest-progress", "finalist_lookup"], payload);
      if (!payload.started) {
        setFeedback((current) => ({
          ...current,
          finalist_lookup: {
            title: "Buscar estados finalistas",
            error: "Ya existe una búsqueda de estados finalistas en curso."
          }
        }));
      }
    },
    onError: (error) => {
      setFeedback((current) => ({
        ...current,
        finalist_lookup: {
          title: "Buscar estados finalistas",
          error: error instanceof Error ? error.message : "Error inesperado."
        }
      }));
    }
  });

  useEffect(() => {
    const progressByConnector: Partial<Record<Connector, IngestProgressPayload | undefined>> = {
      jira: jiraProgress.data,
      helix: helixProgress.data,
      finalist_lookup: finalistLookupProgress.data
    };
    (["jira", "helix", "finalist_lookup"] as Connector[]).forEach((connector) => {
      const progress = progressByConnector[connector];
      if (!progress || progress.state === "idle" || progress.state === "running") {
        return;
      }
      const runId = Number(progress.runId || 0);
      if (!runId || lastHandledRunByConnector[connector] === runId) {
        return;
      }
      if (progress.result) {
        setFeedback((current) => ({
          ...current,
          [connector]: {
            title:
              connector === "jira"
                ? "Resultado reingesta Jira"
                : connector === "helix"
                  ? "Resultado reingesta Helix"
                  : "Resultado búsqueda estados finalistas",
            result: progress.result
          }
        }));
      }
      setLastHandledRunByConnector((current) => ({
        ...current,
        [connector]: runId
      }));
      void invalidateRadarData();
    });
  }, [
    helixProgress.data,
    finalistLookupProgress.data,
    jiraProgress.data,
    lastHandledRunByConnector
  ]);

  if (settings.isLoading || overview.isLoading) {
    return (
      <section className="page-stack">
        <section className="panel empty-panel">
          <h3>Cargando ingesta</h3>
          <p>Recuperando configuración y estado de las fuentes.</p>
        </section>
      </section>
    );
  }

  if (settings.isError || overview.isError || !settings.data || !overview.data) {
    const message =
      settings.error instanceof Error
        ? settings.error.message
        : overview.error instanceof Error
          ? overview.error.message
          : "No se ha podido cargar la pantalla de ingesta.";
    return (
      <section className="page-stack">
        <section className="panel empty-panel">
          <h3>No se ha podido cargar la ingesta</h3>
          <p>{message}</p>
        </section>
      </section>
    );
  }

  const ingestNavigation = (
    <section className="panel insights-tabs-shell">
      <nav className="subtab-strip" aria-label="Conectores y traslado de datos">
        {INGEST_TABS.map((item) => (
          <button
            key={item}
            type="button"
            className={cn(
              "subtab-button",
              activeTab === item && "subtab-button-active"
            )}
            onClick={() => setActiveTab(item)}
          >
            {ingestTabLabel(item)}
          </button>
        ))}
      </nav>
    </section>
  );

  if (activeTab === "export") {
    const scopeMode = workspace?.scopeMode ?? dashboardState.params.scopeMode;
    const sourceIds =
      scopeMode === "country"
        ? (workspace?.countryRollupSourceIds ?? [])
        : [workspace?.selectedSourceId ?? dashboardState.params.sourceId].filter(Boolean);
    const sourceLabels = (workspace?.sources ?? [])
      .filter((source) => sourceIds.includes(source.source_id))
      .map((source) => source.alias);
    return (
      <section className="page-stack">
        {ingestNavigation}
        <DataTransferPanel
          scopeReady={workspaceReady}
          exportScope={{
            country: workspace?.selectedCountry ?? dashboardState.params.country,
            scopeMode,
            sourceIds,
            sourceLabels
          }}
        />
      </section>
    );
  }

  const connector = activeTab;
  const copy = CONNECTOR_COPY[connector];
  const sourceRows =
    connector === "helix" ? settings.data.helixSources : settings.data.jiraSources;
  const selectedSourceIds = connector === "helix" ? helixSelection : jiraSelection;
  const selectionMutation =
    connector === "helix" ? helixSelectionMutation : jiraSelectionMutation;
  const testMutation = connector === "helix" ? helixTestMutation : jiraTestMutation;
  const ingestStartMutation =
    connector === "jira"
      ? jiraIngestStartMutation
      : connector === "helix"
        ? helixIngestStartMutation
        : finalistLookupStartMutation;
  const connectorProgress =
    connector === "jira"
      ? jiraProgress.data
      : connector === "helix"
        ? helixProgress.data
        : finalistLookupProgress.data;
  const connectorOverview = overview.data[connector];
  const selectionCount = selectedSourceIds.length;
  const isBusy =
    selectionMutation.isPending ||
    testMutation.isPending ||
    ingestStartMutation.isPending ||
    Boolean(connectorProgress?.active);
  const displayedLastIngest = connectorOverview.lastIngest;

  function handleToggle(sourceId: string) {
    const current = connector === "helix" ? helixSelection : jiraSelection;
    const next = current.includes(sourceId)
      ? current.filter((item) => item !== sourceId)
      : [...current, sourceId];
    if (connector !== "helix") {
      setJiraSelection(next);
      jiraSelectionMutation.mutate(next);
    } else {
      setHelixSelection(next);
      helixSelectionMutation.mutate(next);
    }
  }

  return (
    <section className="page-stack">
      {ingestNavigation}

      <section className="panel page-stack">
        <p className="inline-caption">
          {copy.configuredLabel}: {connectorOverview.configuredCount}
        </p>
        <div className="page-stack">
          <div>
            <h3>{copy.title}</h3>
            <p className="inline-caption">{copy.helpText}</p>
          </div>
          <IngestSourceTable
            connector={connector}
            sources={sourceRows}
            selectedSourceIds={selectedSourceIds}
            disabled={selectionMutation.isPending}
            onToggle={handleToggle}
          />
          <p className="inline-caption">
            {copy.selectionLabel}: {selectionCount}/{sourceRows.length}
          </p>
        </div>

        <div className="ingest-action-row">
          {copy.canTest ? (
            <button
              type="button"
              className="secondary-button"
              disabled={isBusy || selectionCount === 0}
              onClick={() => testMutation.mutate(selectedSourceIds)}
            >
              {testMutation.isPending ? `Probando ${activeTab}...` : copy.testLabel}
            </button>
          ) : null}
          <button
            type="button"
            className="action-button"
            disabled={isBusy || selectionCount === 0}
            onClick={() => ingestStartMutation.mutate(selectedSourceIds)}
          >
            {connectorProgress?.active || ingestStartMutation.isPending
              ? connector === "finalist_lookup"
                ? "Buscando estados finalistas..."
                : `Reingestando ${activeTab}...`
              : copy.runLabel}
          </button>
        </div>

        {connectorProgress?.active ? (
          <p className="inline-caption">
            {connector === "finalist_lookup"
              ? "Lookup en curso por ARSQL no interactivo; no se abrirá navegador por lote."
              : "Ingesta en curso. Solo en esta acción puede solicitarse acceso a navegador o cookies si la fuente lo requiere."}
          </p>
        ) : null}

        <LiveProgressPanel connector={connector} progress={connectorProgress} />
        <FeedbackPanel feedback={feedback[connector]} />
      </section>

      <section className="panel page-stack">
        <div>
          <h3>{copy.lastRunTitle}</h3>
          {connectorProgress?.active ? (
            <p className="inline-caption">
              Nueva ingesta en curso: se mantiene visible el último snapshot estable mientras
              avanza el pipeline.
            </p>
          ) : null}
        </div>
        <JsonBlock payload={displayedLastIngest} />
      </section>
    </section>
  );
}
