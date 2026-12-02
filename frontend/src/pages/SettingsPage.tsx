import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOutletContext } from "react-router-dom";
import type { ShellContextValue } from "../components/AppShell";
import {
  fetchJson,
  importSourcesExcel,
  normalizeSettingsPayload,
  postJson,
  putJson,
  saveSourcesExcel,
  type CacheInventoryRow,
  type DownloadTargetPayload,
  type SavedFilePayload,
  type SettingsSourcesImportPayload,
  type SettingsPayload,
  type WorkspaceSource
} from "../lib/api";
import { invalidateDashboardQueries } from "../lib/queryCache";
import { cn } from "../lib/cn";
import "../lib/responsive.js";
import {
  flushTelemetry,
  trackTelemetry,
  type TelemetrySummary
} from "../lib/telemetry";

const IngestPage = lazy(() =>
  import("./IngestPage").then((module) => ({ default: module.IngestPage }))
);

const FunctionalityTaxonomiesPage = lazy(() =>
  import("./FunctionalityTaxonomiesPage").then((module) => ({
    default: module.FunctionalityTaxonomiesPage
  }))
);

const ContactCenterPymePage = lazy(() =>
  import("./ContactCenterPymePage").then((module) => ({
    default: module.ContactCenterPymePage
  }))
);

const businessCatalogs = [
  { id: "preferences", label: "Preferencias" },
  { id: "jira", label: "Jira" },
  { id: "helix", label: "Helix" },
  { id: "rollups", label: "Agregador" },
  { id: "taxonomies", label: "Taxonomías" },
  { id: "contact-center-pyme", label: "Contact Center PYME" },
  { id: "ingest", label: "Ingesta" },
  { id: "storage", label: "Almacenamiento y Archivos" },
  { id: "summary", label: "Gráficos de Resumen" }
] as const;

const settingsTabs = [
  { id: "business", label: "Configuración de negocio" },
  { id: "logs", label: "Logs" },
  { id: "cache", label: "Cache" }
] as const;

type SourceDraftRow = WorkspaceSource & {
  draftKey: string;
  markedForDeletion?: boolean;
};

const trendChartCatalog = [
  ["timeseries", "Evolución (últimos 90 días)"],
  ["age_buckets", "Distribución antigüedad (abiertas)"],
  ["resolution_hist", "Días abiertas por prioridad"],
  ["open_priority_pie", "Issues abiertos por prioridad (pie)"],
  ["open_status_bar", "Issues por Estado (bar)"]
] as const;

function asText(value: string | number | undefined) {
  return String(value ?? "");
}

function asciiFold(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

function slugToken(value: string) {
  const token = asciiFold(String(value || ""))
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return token || "default";
}

function buildSourceId(sourceType: string, country: string, alias: string) {
  return `${slugToken(sourceType)}:${slugToken(country)}:${slugToken(alias)}`;
}

function helixOwnerSupportCompanyForCountry(country: string) {
  const byCountry: Record<string, string> = {
    argentina: "BBVA Argentina",
    colombia: "BBVA Colombia",
    espana: "BBVA España",
    mexico: "BBVA México",
    peru: "BBVA Perú"
  };
  return byCountry[slugToken(country)] ?? "";
}

function parseCsv(raw: string | number | undefined) {
  return String(raw ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeBool(value: string | number | undefined, fallback = false) {
  const token = String(value ?? "").trim().toLowerCase();
  if (!token) {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(token);
}

let sourceDraftKeyCounter = 0;

function nextSourceDraftKey() {
  sourceDraftKeyCounter += 1;
  return `source-draft-${sourceDraftKeyCounter}`;
}

function sortSourceRows<T extends { country: string; alias: string }>(rows: T[]) {
  return [...rows].sort((left, right) => {
    const byCountry = String(left.country || "").localeCompare(String(right.country || ""), "es", {
      sensitivity: "base"
    });
    if (byCountry !== 0) {
      return byCountry;
    }
    return String(left.alias || "").localeCompare(String(right.alias || ""), "es", {
      sensitivity: "base"
    });
  });
}

function normalizeCookieSource(value: string | number | undefined, fallback = "browser") {
  const token = String(value ?? "")
    .trim()
    .toLowerCase();
  if (["browser", "manual"].includes(token)) {
    return token;
  }
  return fallback;
}

function withSourceDrafts(rows: WorkspaceSource[]) {
  return sortSourceRows(rows).map((row) => ({
    ...row,
    draftKey: nextSourceDraftKey(),
    markedForDeletion: false
  }));
}

function emptyJiraRow(country: string): SourceDraftRow {
  return {
    draftKey: nextSourceDraftKey(),
    source_id: "",
    source_type: "jira",
    country,
    alias: "",
    po_team_leader: "",
    dashboard_url: "",
    jql: "",
    markedForDeletion: false
  };
}

function emptyHelixRow(country: string): SourceDraftRow {
  return {
    draftKey: nextSourceDraftKey(),
    source_id: "",
    source_type: "helix",
    country,
    alias: "",
    owner_support_company: helixOwnerSupportCompanyForCountry(country),
    service_origin_n1: "ENTERPRISE WEB",
    service_origin_n2: "",
    markedForDeletion: false
  };
}

function SourceTable({
  title,
  caption,
  rows,
  countries,
  isJira,
  onChange,
  onAddRow
}: {
  title: string;
  caption: string;
  rows: SourceDraftRow[];
  countries: string[];
  isJira: boolean;
  onChange: (rows: SourceDraftRow[]) => void;
  onAddRow: () => void;
}) {
  function updateRow(index: number, patch: Partial<SourceDraftRow>) {
    onChange(
      rows.map((row, rowIndex) => {
        if (rowIndex !== index) {
          return row;
        }
        const nextRow = { ...row, ...patch };
        if (!nextRow.source_type || nextRow.source_type === "helix") {
          nextRow.owner_support_company = helixOwnerSupportCompanyForCountry(nextRow.country);
        }
        return {
          ...nextRow,
          source_id:
            nextRow.source_id ||
            (nextRow.alias ? buildSourceId(nextRow.source_type, nextRow.country, nextRow.alias) : "")
        };
      })
    );
  }

  return (
    <section className="panel-card page-stack">
      <div className="content-heading">
        <div>
          <h3>{title}</h3>
          <p>{caption}</p>
        </div>
        <button type="button" className="secondary-button" onClick={onAddRow}>
          Añadir fila
        </button>
      </div>

      <div className={cn("source-table-grid", isJira ? "source-table-grid-jira" : "source-table-grid-helix")}>
        <div className="source-table-head">
          <span>Eliminar</span>
          <span>País</span>
          <span>Alias</span>
          {isJira ? <span>PO / Team Leader</span> : null}
          {isJira ? <span>Cuadro de mando JIRA</span> : null}
          {isJira ? <span>JQL</span> : null}
          {!isJira ? <span>Owner Support Company</span> : null}
          {!isJira ? <span>Servicio Origen N1</span> : null}
          {!isJira ? <span>Servicio Origen N2</span> : null}
        </div>
        {rows.map((row, index) => (
          <div className="source-table-row" key={row.draftKey}>
            <label className="table-checkbox">
              <input
                type="checkbox"
                checked={Boolean(row.markedForDeletion)}
                onChange={(event) => updateRow(index, { markedForDeletion: event.target.checked })}
              />
              <span />
            </label>
            <select
              value={row.country}
              onChange={(event) => updateRow(index, { country: event.target.value })}
            >
              {countries.map((country) => (
                <option key={country} value={country}>
                  {country}
                </option>
              ))}
            </select>
            <input
              value={row.alias}
              onChange={(event) => updateRow(index, { alias: event.target.value })}
            />
            {isJira ? (
              <input
                value={row.po_team_leader ?? ""}
                onChange={(event) => updateRow(index, { po_team_leader: event.target.value })}
              />
            ) : null}
            {isJira ? (
              <input
                type="url"
                placeholder="https://..."
                value={row.dashboard_url ?? ""}
                onChange={(event) => updateRow(index, { dashboard_url: event.target.value })}
              />
            ) : null}
            {isJira ? (
              <input
                value={row.jql ?? ""}
                onChange={(event) => updateRow(index, { jql: event.target.value })}
              />
            ) : null}
            {!isJira ? (
              <input
                value={row.owner_support_company ?? ""}
                readOnly
                aria-readonly="true"
              />
            ) : null}
            {!isJira ? (
              <input
                value={row.service_origin_n1 ?? ""}
                onChange={(event) => updateRow(index, { service_origin_n1: event.target.value })}
              />
            ) : null}
            {!isJira ? (
              <input
                value={row.service_origin_n2 ?? ""}
                onChange={(event) => updateRow(index, { service_origin_n2: event.target.value })}
              />
            ) : null}
          </div>
        ))}
      </div>
      <p className="inline-caption">
        Las filas marcadas se eliminarán al guardar y se purgará la cache asociada a ese origen.
      </p>
    </section>
  );
}

function RollupSourceSelector({
  country,
  sources,
  selectedIds,
  onChange
}: {
  country: string;
  sources: WorkspaceSource[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
}) {
  const selectedLabels = sources
    .filter((source) => selectedIds.includes(source.source_id))
    .map((source) => `${source.alias} · ${String(source.source_type || "").toUpperCase()}`);
  const summary =
    selectedLabels.length === 0
      ? "Selecciona orígenes"
      : selectedLabels.length === 1
        ? selectedLabels[0]
        : `${selectedLabels.length} orígenes seleccionados`;

  return (
    <article className="rollup-country-card">
      <div>
        <strong>{country}</strong>
        <p>Selecciona todos los orígenes agregados que apliquen al país.</p>
      </div>

      {sources.length === 0 ? (
        <span className="issue-list-empty">Sin orígenes disponibles.</span>
      ) : (
        <details className="filter-combo rollup-select">
          <summary className="filter-combo-summary">
            <span>{country}</span>
            <strong
              className={selectedLabels.length === 0 ? "filter-combo-summary-placeholder" : undefined}
            >
              {summary}
            </strong>
          </summary>
          <div className="filter-combo-menu rollup-select-menu">
            {sources.map((source) => {
              const checked = selectedIds.includes(source.source_id);
              return (
                <label
                  key={source.source_id}
                  className={cn(
                    "filter-check rollup-select-option",
                    checked && "rollup-select-option-active"
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const nextIds = checked
                        ? selectedIds.filter((item) => item !== source.source_id)
                        : [...selectedIds, source.source_id];
                      onChange(nextIds);
                    }}
                  />
                  <span className="filter-check-value">
                    {source.alias} · {String(source.source_type || "").toUpperCase()}
                  </span>
                </label>
              );
            })}
          </div>
        </details>
      )}
    </article>
  );
}

export function SettingsPage() {
  const { dashboardState } = useOutletContext<ShellContextValue>();
  const queryClient = useQueryClient();
  const compact = useSyncExternalStore(window.RadarResponsive.subscribe, window.RadarResponsive.isCompact);
  // Keep the existing URL parameter as the single source of truth for the selected catalog.
  const availableCatalogs = businessCatalogs.filter((catalog) => catalog.id !== "ingest" || !compact);
  const selected = dashboardState.params.settingsTab;
  const activeTab = selected === "cache" || selected === "telemetry" ||
    availableCatalogs.some((catalog) => catalog.id === selected)
    ? selected
    : selected === "business" ? "storage" : "preferences";
  const activeSection = activeTab === "telemetry" ? "logs" : activeTab === "cache" ? "cache" : "business";
  useEffect(() => {
    if (compact && dashboardState.params.settingsTab === "ingest") {
      dashboardState.update({ settingsTab: "preferences" });
    }
  }, [compact, dashboardState]);

  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async () =>
      normalizeSettingsPayload(await fetchJson<SettingsPayload>("/api/settings"))
  });
  const cache = useQuery({
    queryKey: ["cache-inventory"],
    queryFn: () => fetchJson<CacheInventoryRow[]>("/api/cache/inventory"),
    enabled: activeTab === "cache"
  });
  const downloadTarget = useQuery({
    queryKey: ["download-target"],
    queryFn: () => fetchJson<DownloadTargetPayload>("/api/downloads/target"),
    enabled: activeTab === "storage"
  });
  const [telemetryDays, setTelemetryDays] = useState<number>(30);
  const telemetrySummary = useQuery({
    queryKey: ["telemetry-summary", telemetryDays],
    queryFn: () =>
      fetchJson<TelemetrySummary>("/api/telemetry/summary", { days: telemetryDays }),
    enabled: activeTab === "telemetry",
    staleTime: 10_000
  });

  const [draft, setDraft] = useState<SettingsPayload | null>(null);
  const [savedPayload, setSavedPayload] = useState<SettingsPayload | null>(null);
  const [jiraRows, setJiraRows] = useState<SourceDraftRow[]>([]);
  const [helixRows, setHelixRows] = useState<SourceDraftRow[]>([]);
  const [flashMessage, setFlashMessage] = useState<string>("");
  const [jiraExcelBusy, setJiraExcelBusy] = useState<boolean>(false);
  const [jiraExcelInputKey, setJiraExcelInputKey] = useState<number>(0);
  const [helixExcelBusy, setHelixExcelBusy] = useState<boolean>(false);
  const [helixExcelInputKey, setHelixExcelInputKey] = useState<number>(0);
  const [downloadsPromptDismissed, setDownloadsPromptDismissed] = useState<boolean>(false);
  const [telemetryExportBusy, setTelemetryExportBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!settings.data) {
      return;
    }
    const normalized = normalizeSettingsPayload(settings.data);
    setDraft(normalized);
    setSavedPayload(normalized);
    setJiraRows(withSourceDrafts(normalized.jiraSources));
    setHelixRows(withSourceDrafts(normalized.helixSources));
    setDownloadsPromptDismissed(false);
  }, [settings.data]);

  const saveSettings = useMutation({
    mutationFn: (payload: SettingsPayload) => putJson<SettingsPayload>("/api/settings", payload)
  });
  const restoreSettings = useMutation({
    mutationFn: () =>
      postJson<{ restoredFrom: string; settings: SettingsPayload }>("/api/settings/restore-from-example", {})
  });
  const resetCache = useMutation({
    mutationFn: (cacheId: string) => postJson("/api/cache/reset", { cacheId })
  });

  const countries = draft?.supportedCountries ?? [];

  const configuredSourcesByCountry = useMemo(() => {
    const out = new Map<string, WorkspaceSource[]>();
    const activeSources = Object.entries(savedPayload?.rollupEligibleSourcesByCountry ?? {}).flatMap(
      ([country, rows]) =>
        (rows ?? []).map((row) => ({
          ...row,
          country: row.country || country
        }))
    );
    activeSources.forEach((row) => {
      const existing = out.get(row.country) ?? [];
      if (existing.some((source) => source.source_id === row.source_id)) {
        return;
      }
      out.set(row.country, [...existing, row]);
    });
    return out;
  }, [savedPayload?.rollupEligibleSourcesByCountry]);

  if (settings.isError) {
    return <section className="inline-notice inline-notice-error" role="alert">{settings.error.message}</section>;
  }

  if (!draft || !savedPayload) {
    return (
      <section className="section-summary">
        <h3>Cargando configuración...</h3>
      </section>
    );
  }

  const values = draft.values;
  const configuredDownloadDir = asText(values.REPORT_PPT_DOWNLOAD_DIR);
  const suggestedDownloadDir = asText(downloadTarget.data?.directory);
  const effectiveDownloadDir = configuredDownloadDir || suggestedDownloadDir;
  const savedFavorites = parseCsv(
    asText(values.DASHBOARD_SUMMARY_CHARTS || values.TREND_SELECTED_CHARTS)
  );
  const chartIds = trendChartCatalog.map(([id]) => id);
  const favorites = [
    savedFavorites[0] ?? chartIds[0],
    savedFavorites[1] ?? chartIds[1] ?? chartIds[0],
    savedFavorites[2] ?? chartIds[2] ?? chartIds[0]
  ];
  const analysisLookbackOptions = Array.from(
    new Set([1, 3, 6, 12, 18, 24, Number.parseInt(asText(values.ANALYSIS_LOOKBACK_MONTHS), 10) || 12])
  ).sort((left, right) => left - right);
  const setValue = (key: string, next: string | number) => {
    setDraft({
      ...draft,
      values: {
        ...draft.values,
        [key]: next
      }
    });
  }

  const labelsText = (country: string) => {
    return (draft.jiraRootCauseLabelsByCountry[country] ?? []).join("\n");
  }

  function parseLabelText(raw: string) {
    const seen = new Set<string>();
    return raw
      .split(/[\n,;]+/g)
      .map((item) => item.trim())
      .filter((item) => {
        const key = asciiFold(item).toLowerCase();
        if (!item || seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
  }

  const setRootCauseLabels = (country: string, raw: string) => {
    const labels = parseLabelText(raw);
    const next = { ...draft.jiraRootCauseLabelsByCountry };
    if (labels.length > 0) {
      next[country] = labels;
    } else {
      delete next[country];
    }
    setDraft({
      ...draft,
      jiraRootCauseLabelsByCountry: next
    });
  }

  function syncFromSaved(next: SettingsPayload, flash: string) {
    const normalized = normalizeSettingsPayload(next);
    setSavedPayload(normalized);
    setDraft(normalized);
    setJiraRows(withSourceDrafts(normalized.jiraSources));
    setHelixRows(withSourceDrafts(normalized.helixSources));
    setFlashMessage(flash);
    void invalidateDashboardQueries(queryClient);
    [
      ["functionality-taxonomy"],
      ["settings"],
      ["settings-ingest"],
      ["cache-inventory"]
    ].forEach((queryKey) => {
      void queryClient.invalidateQueries({ queryKey });
    });
  }

  async function purgeDeletedSources(sourceIds: string[]) {
    const uniqueSourceIds = Array.from(
      new Set(sourceIds.map((sourceId) => sourceId.trim()).filter(Boolean))
    );
    await Promise.all(
      uniqueSourceIds.map((sourceId) =>
        postJson("/api/cache/purge-source", {
          sourceId
        })
      )
    );
  }

  const savePreferences = async () => {
    const payload: SettingsPayload = {
      ...savedPayload,
      values: {
        ...savedPayload.values,
        ANALYSIS_LOOKBACK_MONTHS: Number.parseInt(asText(values.ANALYSIS_LOOKBACK_MONTHS), 10) || 12,
        QUINCENA_LAST_FINISHED_ONLY: normalizeBool(values.QUINCENA_LAST_FINISHED_ONLY)
          ? "true"
          : "false",
        PERIOD_REPORT_FUNCTIONALITY_DETAIL_ENABLED: normalizeBool(
          values.PERIOD_REPORT_FUNCTIONALITY_DETAIL_ENABLED,
          false
        )
          ? "true"
          : "false",
        OPEN_ISSUES_FOCUS_MODE: asText(values.OPEN_ISSUES_FOCUS_MODE || "criticidad_alta"),
        PERIOD_PPT_TEMPLATE_PATH: ""
      },
      jiraRootCauseLabelsByCountry: draft.jiraRootCauseLabelsByCountry
    };
    const saved = await saveSettings.mutateAsync(payload);
    syncFromSaved(saved, "Preferencias guardadas.");
  }

  const saveBusiness = async () => {
    const summaryCsv = favorites.join(",");
    const patch: SettingsPayload["values"] = activeTab === "storage"
      ? { REPORT_PPT_DOWNLOAD_DIR: configuredDownloadDir }
      : { DASHBOARD_SUMMARY_CHARTS: summaryCsv, TREND_SELECTED_CHARTS: summaryCsv };
    const saved = await saveSettings.mutateAsync({
      ...savedPayload, values: { ...savedPayload.values, ...patch }
    });
    syncFromSaved(saved, "Catálogo guardado.");
  };

  const saveJira = async () => {
    const deletedSourceIds = jiraRows
      .filter((row) => row.markedForDeletion)
      .map((row) => row.source_id);
    const jiraRowsToSave = sortSourceRows(
      jiraRows
        .filter((row) => !row.markedForDeletion)
        .map(({ draftKey: _draftKey, markedForDeletion: _markedForDeletion, ...row }) => row)
    );
    const payload: SettingsPayload = {
      ...savedPayload,
      values: {
        ...savedPayload.values,
        JIRA_BASE_URL: asText(values.JIRA_BASE_URL),
        JIRA_BROWSER: asText(values.JIRA_BROWSER || "chrome"),
        JIRA_COOKIE_SOURCE: normalizeCookieSource(values.JIRA_COOKIE_SOURCE, "browser"),
        JIRA_COOKIE_HEADER: asText(values.JIRA_COOKIE_HEADER)
      },
      jiraSources: jiraRowsToSave,
    };
    const saved = await saveSettings.mutateAsync(payload);
    await purgeDeletedSources(deletedSourceIds);
    syncFromSaved(
      saved,
      deletedSourceIds.length > 0
        ? "Configuración Jira y saneado de fuentes aplicados."
        : "Configuración Jira guardada."
    );
  }

  const saveHelix = async () => {
    const deletedSourceIds = helixRows
      .filter((row) => row.markedForDeletion)
      .map((row) => row.source_id);
    const helixRowsToSave = sortSourceRows(
      helixRows
        .filter((row) => !row.markedForDeletion)
        .map(({ draftKey: _draftKey, markedForDeletion: _markedForDeletion, ...row }) => row)
    );
    const payload: SettingsPayload = {
      ...savedPayload,
      values: {
        ...savedPayload.values,
        HELIX_PROXY: asText(values.HELIX_PROXY),
        HELIX_BROWSER: asText(values.HELIX_BROWSER || "chrome"),
        HELIX_SSL_VERIFY: normalizeBool(values.HELIX_SSL_VERIFY, true) ? "true" : "false",
        HELIX_DASHBOARD_URL: asText(values.HELIX_DASHBOARD_URL),
        HELIX_ARSQL_DASHBOARD_URL: asText(values.HELIX_ARSQL_DASHBOARD_URL),
        HELIX_COOKIE_SOURCE: normalizeCookieSource(values.HELIX_COOKIE_SOURCE, "browser"),
        HELIX_COOKIE_HEADER: asText(values.HELIX_COOKIE_HEADER)
      },
      helixSources: helixRowsToSave
    };
    const saved = await saveSettings.mutateAsync(payload);
    await purgeDeletedSources(deletedSourceIds);
    syncFromSaved(
      saved,
      deletedSourceIds.length > 0
        ? "Configuración Helix y saneado de fuentes aplicados."
        : "Configuración Helix guardada."
    );
  }

  async function saveJiraSourcesExcel() {
    setJiraExcelBusy(true);
    try {
      const saved: SavedFilePayload = await saveSourcesExcel("jira");
      setFlashMessage(`Excel Jira guardado en ${saved.savedPath}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? "Error desconocido");
      setFlashMessage(`No se pudo guardar el Excel Jira: ${detail}`);
    } finally {
      setJiraExcelBusy(false);
    }
  }

  async function importJiraSourcesExcel(file: File | null) {
    if (!file) {
      return;
    }
    setJiraExcelBusy(true);
    try {
      const imported: SettingsSourcesImportPayload = await importSourcesExcel("jira", file);
      setJiraRows(withSourceDrafts(imported.rows));
      if (imported.settingsValues) {
        setDraft((current) =>
          current
            ? {
                ...current,
                values: {
                  ...current.values,
                  ...imported.settingsValues
                }
              }
            : current
        );
      }
      const warnings = imported.warnings.length;
      setFlashMessage(
        `Excel Jira cargado: ${imported.importedRows} filas importadas, ` +
          `${imported.skippedRows} omitidas${warnings > 0 ? `, ${warnings} advertencias` : ""}. ` +
          "Revisa y guarda la configuración."
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? "Error desconocido");
      setFlashMessage(`No se pudo cargar el Excel Jira: ${detail}`);
    } finally {
      setJiraExcelBusy(false);
      setJiraExcelInputKey((prev) => prev + 1);
    }
  }

  async function saveHelixSourcesExcel() {
    setHelixExcelBusy(true);
    try {
      const saved: SavedFilePayload = await saveSourcesExcel("helix");
      setFlashMessage(`Excel Helix guardado en ${saved.savedPath}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? "Error desconocido");
      setFlashMessage(`No se pudo guardar el Excel Helix: ${detail}`);
    } finally {
      setHelixExcelBusy(false);
    }
  }

  async function importHelixSourcesExcel(file: File | null) {
    if (!file) {
      return;
    }
    setHelixExcelBusy(true);
    try {
      const imported: SettingsSourcesImportPayload = await importSourcesExcel("helix", file);
      setHelixRows(withSourceDrafts(imported.rows));
      if (imported.settingsValues) {
        setDraft((current) =>
          current
            ? {
                ...current,
                values: {
                  ...current.values,
                  ...imported.settingsValues
                }
              }
            : current
        );
      }
      const warnings = imported.warnings.length;
      setFlashMessage(
        `Excel Helix cargado: ${imported.importedRows} filas importadas, ` +
          `${imported.skippedRows} omitidas${warnings > 0 ? `, ${warnings} advertencias` : ""}. ` +
          "Revisa y guarda la configuración."
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? "Error desconocido");
      setFlashMessage(`No se pudo cargar el Excel Helix: ${detail}`);
    } finally {
      setHelixExcelBusy(false);
      setHelixExcelInputKey((prev) => prev + 1);
    }
  }

  const saveRollups = async () => {
    const sanitizedRollups = Object.fromEntries(
      Object.entries(draft.countryRollupSources).flatMap(([country, sourceIds]) => {
        const allowedSourceIds = new Set(
          (configuredSourcesByCountry.get(country) ?? []).map((source) => source.source_id)
        );
        const selected = sourceIds.filter((sourceId, index) => {
          return allowedSourceIds.has(sourceId) && sourceIds.indexOf(sourceId) === index;
        });
        return selected.length > 0 ? [[country, selected]] : [];
      })
    );
    const saved = await saveSettings.mutateAsync({
      ...savedPayload,
      countryRollupSources: sanitizedRollups
    });
    syncFromSaved(saved, "Agregados guardados.");
  }

  async function handleRestore() {
    const restored = await restoreSettings.mutateAsync();
    syncFromSaved(restored.settings, "Configuración restaurada desde la plantilla base.");
  }

  async function downloadTelemetryExport() {
    setTelemetryExportBusy(true);
    trackTelemetry("telemetry_export_requested");
    try {
      await flushTelemetry();
      const saved = await postJson<SavedFilePayload>("/api/telemetry/export/save", {
        days: telemetryDays
      });
      setFlashMessage(`Telemetría guardada en ${saved.savedPath}`);
      await telemetrySummary.refetch();
    } catch (error) {
      setFlashMessage(error instanceof Error ? error.message : "No se pudo descargar la telemetría.");
    } finally {
      setTelemetryExportBusy(false);
    }
  }

  function setFavorite(index: number, nextValue: string) {
    const nextFavorites = [...favorites];
    nextFavorites[index] = nextValue;
    setValue("DASHBOARD_SUMMARY_CHARTS", nextFavorites.join(","));
    setValue("TREND_SELECTED_CHARTS", nextFavorites.join(","));
  }

  return (
    <section className="page-stack">
      <section className="panel settings-tabs-shell">
        <div className="panel-head">
          <div>
            <p className="section-kicker">Configuración</p>
            <h3>Administración del radar</h3>
          </div>
        </div>
        <nav className="admin-tabs" aria-label="Secciones de Administración" role="tablist">
          {settingsTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              id={`admin-tab-${tab.id}`}
              className={cn("admin-tab", activeSection === tab.id && "active")}
              role="tab"
              aria-selected={activeSection === tab.id}
              aria-controls={`admin-panel-${tab.id}`}
              onClick={() => dashboardState.update({
                settingsTab: tab.id === "business" ? (activeSection === "business" ? activeTab : "preferences")
                  : tab.id === "logs" ? "telemetry" : "cache"
              })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        {flashMessage ? <p className="inline-caption">{flashMessage}</p> : null}
      </section>

      <section id={`admin-panel-${activeSection}`} className="admin-tab-panel page-stack" role="tabpanel" aria-labelledby={`admin-tab-${activeSection}`}>
      {activeSection === "business" ? (
        <section className="admin-content panel">
          <div className="panel-header"><div><h3>Configuración de negocio</h3></div></div>
          <div className="panel-body">
            <label className="select-field">Catálogo
              <select id="admin-business-section" className="select-control" value={activeTab} onChange={(event) => dashboardState.update({ settingsTab: event.target.value })}>
                {availableCatalogs.map((catalog) => <option key={catalog.id} value={catalog.id}>{catalog.label}</option>)}
              </select>
            </label>
          </div>
        </section>
      ) : null}

      {activeSection === "logs" ? (
        <section className="admin-content panel">
          <div className="panel-header"><div><h3>Logs</h3></div></div>
          <div className="panel-body">
            <label className="select-field">Registro
              <select id="admin-log-section" className="select-control" defaultValue="telemetry">
                <option value="telemetry">Telemetría</option>
              </select>
            </label>
          </div>
        </section>
      ) : null}

      {activeTab === "ingest" ? (
        <Suspense fallback={<section className="panel empty-panel">Cargando ingesta...</section>}>
          <IngestPage />
        </Suspense>
      ) : null}

      {activeTab === "taxonomies" ? (
        <Suspense fallback={<section className="panel empty-panel">Cargando taxonomía...</section>}>
          <FunctionalityTaxonomiesPage />
        </Suspense>
      ) : null}

      {activeTab === "preferences" ? (
        <section className="page-stack">
          <section className="settings-grid-stack">
            <article className="panel-card page-stack">
              <h3>Profundidad del análisis</h3>
              <label className="field">
                <span>Meses analizados en backlog</span>
                <select
                  value={asText(values.ANALYSIS_LOOKBACK_MONTHS || 12)}
                  onChange={(event) =>
                    setValue(
                      "ANALYSIS_LOOKBACK_MONTHS",
                      Number.parseInt(event.target.value, 10) || 12
                    )
                  }
                >
                  {analysisLookbackOptions.map((option) => (
                    <option key={option} value={option}>
                      {option} {option === 1 ? "mes" : "meses"}
                    </option>
                  ))}
                </select>
              </label>
            </article>

            <article className="panel-card page-stack">
              <h3>Alcance quincenal</h3>
              <label className="checkbox-field checkbox-field-panel">
                <input
                  type="checkbox"
                  checked={normalizeBool(values.QUINCENA_LAST_FINISHED_ONLY)}
                  onChange={(event) =>
                    setValue("QUINCENA_LAST_FINISHED_ONLY", event.target.checked ? "true" : "false")
                  }
                />
                <span>Usar última quincena finalizada</span>
              </label>
            </article>

            <article className="panel-card page-stack">
              <div className="content-heading">
                <div>
                  <h3>Fuentes Jira por país</h3>
                  <p>Etiquetas JIRA para evolutivos de causa raíz</p>
                </div>
              </div>
              <div className="source-table-grid jira-root-cause-label-grid">
                <div className="source-table-head">
                  <span>País</span>
                  <span>LABELS / etiquetas JIRA</span>
                  <span>Activas</span>
                </div>
                {countries.map((country) => {
                  const configuredLabels = draft.jiraRootCauseLabelsByCountry[country] ?? [];
                  return (
                    <div className="source-table-row" key={country}>
                      <strong>{country}</strong>
                      <textarea
                        value={labelsText(country)}
                        onChange={(event) => setRootCauseLabels(country, event.target.value)}
                        placeholder="ROOT_CAUSE_EVOLUTIVO"
                      />
                      <span className="root-cause-label-count">
                        {configuredLabels.length}
                      </span>
                    </div>
                  );
                })}
              </div>
            </article>

          </section>

          <section className="panel-card page-stack">
            <h3>Configuración informe Seguimiento del periodo</h3>
            <label className="checkbox-field checkbox-field-panel">
              <input
                type="checkbox"
                checked={normalizeBool(values.PERIOD_REPORT_FUNCTIONALITY_DETAIL_ENABLED, false)}
                onChange={(event) =>
                  setValue(
                    "PERIOD_REPORT_FUNCTIONALITY_DETAIL_ENABLED",
                    event.target.checked ? "true" : "false"
                  )
                }
              />
              <span>Detalle Incidencias abiertas por funcionalidad</span>
            </label>
            <div className="page-stack">
              <h4>Criterio de foco en abiertas</h4>
              <div className="radio-stack">
                <label className="radio-card">
                  <input
                    type="radio"
                    checked={asText(values.OPEN_ISSUES_FOCUS_MODE || "criticidad_alta") === "criticidad_alta"}
                    onChange={() => setValue("OPEN_ISSUES_FOCUS_MODE", "criticidad_alta")}
                  />
                  <span>Criticidad alta (Impedimento / High / Highest)</span>
                </label>
                <label className="radio-card">
                  <input
                    type="radio"
                    checked={asText(values.OPEN_ISSUES_FOCUS_MODE || "criticidad_alta") === "maestras"}
                    onChange={() => setValue("OPEN_ISSUES_FOCUS_MODE", "maestras")}
                  />
                  <span>Incidencias maestras</span>
                </label>
              </div>
            </div>
          </section>

          <section className="panel-card page-stack">
            <div className="settings-actions-row">
              <button
                type="button"
                className="action-button"
                disabled={saveSettings.isPending}
                onClick={() => void savePreferences()}
              >
                {saveSettings.isPending ? "Guardando..." : "Guardar configuración"}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={restoreSettings.isPending}
                onClick={() => void handleRestore()}
              >
                {restoreSettings.isPending ? "Restaurando..." : "Restaurar ejemplo"}
              </button>
            </div>
          </section>
        </section>
      ) : null}

      {activeTab === "storage" || activeTab === "summary" ? (
        <section className="admin-content panel page-stack" id="admin-business-results">
          {activeTab === "storage" ? (
          <section className="panel-card page-stack">
            <h3>Descargas de informes</h3>
            {!configuredDownloadDir &&
            downloadTarget.data?.source === "system" &&
            !downloadsPromptDismissed ? (
              <section className="inline-notice">
                <strong>Se ha detectado la carpeta Descargas del sistema.</strong>
                <p className="inline-caption">
                  {suggestedDownloadDir || "Usaremos esa ruta cuando generes Excel e informes."}
                </p>
                <div className="settings-actions-row">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setValue("REPORT_PPT_DOWNLOAD_DIR", suggestedDownloadDir)}
                  >
                    Usar Descargas
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setDownloadsPromptDismissed(true)}
                  >
                    Ahora no
                  </button>
                </div>
              </section>
            ) : null}
            <div className="settings-form-grid">
              <label className="field">
                <span>Carpeta de guardado</span>
                <input
                  value={effectiveDownloadDir}
                  onChange={(event) => setValue("REPORT_PPT_DOWNLOAD_DIR", event.target.value)}
                  placeholder={suggestedDownloadDir}
                />
              </label>
            </div>
            <p className="inline-caption">
              Se aplica a los Excel e informes generados por la aplicación. Solo se accederá a la
              carpeta cuando lances una descarga explícita.
            </p>
          </section>

          ) : (
          <section className="panel-card page-stack">
            <h3>Define los 3 gráficos favoritos</h3>
            <div className="settings-form-grid favorites-grid">
              {[0, 1, 2].map((index) => (
                <label className="field" key={index}>
                  <span>Favorito {index + 1}</span>
                  <select
                    value={favorites[index]}
                    onChange={(event) => setFavorite(index, event.target.value)}
                  >
                    {trendChartCatalog.map(([chartId, label]) => (
                      <option key={chartId} value={chartId}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </section>

          )}
          <div className="actions"><button className="button primary" type="button" disabled={saveSettings.isPending} onClick={() => void saveBusiness()}>Guardar configuración</button></div>
        </section>
      ) : null}

      {activeTab === "jira" ? (
        <section className="page-stack">
          <section className="settings-grid-stack">
            <article className="panel-card page-stack">
              <h3>Jira global</h3>
              <div className="settings-form-grid">
                <label className="field">
                  <span>Jira Base URL (global)</span>
                  <input
                    value={asText(values.JIRA_BASE_URL)}
                    onChange={(event) => setValue("JIRA_BASE_URL", event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Navegador Jira</span>
                  <select
                    value={asText(values.JIRA_BROWSER || "chrome")}
                    onChange={(event) => setValue("JIRA_BROWSER", event.target.value)}
                  >
                    <option value="chrome">Chrome</option>
                    <option value="edge">Edge</option>
                  </select>
                </label>
                <label className="field">
                  <span>Modo sesión Jira</span>
                  <select
                    value={normalizeCookieSource(values.JIRA_COOKIE_SOURCE, "browser")}
                    onChange={(event) => setValue("JIRA_COOKIE_SOURCE", event.target.value)}
                  >
                    <option value="browser">Browser (lectura local de sesión)</option>
                    <option value="manual">Manual (sin leer cookies del navegador)</option>
                  </select>
                </label>
                {normalizeCookieSource(values.JIRA_COOKIE_SOURCE, "browser") !== "browser" ? (
                  <label className="field field-wide">
                    <span>Cookie Jira manual (opcional)</span>
                    <input
                      type="password"
                      value={asText(values.JIRA_COOKIE_HEADER)}
                      onChange={(event) => setValue("JIRA_COOKIE_HEADER", event.target.value)}
                    />
                  </label>
                ) : null}
              </div>
            </article>
          </section>

          <SourceTable
            title="Fuentes Jira por país"
            caption="Alias y JQL son obligatorios."
            rows={jiraRows}
            countries={countries}
            isJira
            onChange={setJiraRows}
            onAddRow={() => setJiraRows([...jiraRows, emptyJiraRow(countries[0] ?? "")])}
          />

          <section className="panel-card page-stack">
            <h3>Excel de Fuentes Jira</h3>
            <p className="inline-caption">
              Descarga la configuración actual o carga un Excel para reemplazar la tabla de fuentes.
            </p>
            <div className="settings-actions-row">
              <button
                type="button"
                className="secondary-button"
                disabled={jiraExcelBusy}
                onClick={() => void saveJiraSourcesExcel()}
              >
                Descargar Excel
              </button>
              <label className={cn("secondary-button", "file-upload-button", jiraExcelBusy && "is-disabled")}>
                {jiraExcelBusy ? "Cargando..." : "Cargar Excel"}
                <input
                  key={jiraExcelInputKey}
                  type="file"
                  accept=".xlsx"
                  disabled={jiraExcelBusy}
                  onChange={(event) =>
                    void importJiraSourcesExcel(event.target.files?.[0] ?? null)
                  }
                />
              </label>
            </div>
          </section>

          <section className="panel-card page-stack">
            <div className="settings-actions-row">
              <button
                type="button"
                className="action-button"
                disabled={saveSettings.isPending}
                onClick={() => void saveJira()}
              >
                {saveSettings.isPending ? "Guardando..." : "Guardar configuración"}
              </button>
            </div>
          </section>
        </section>
      ) : null}

      {activeTab === "helix" ? (
        <section className="page-stack">
          <section className="panel-card page-stack">
            <h3>Helix</h3>
            <p className="inline-caption">
              Configuración común de conexión y autenticación para todas las fuentes Helix.
            </p>
            <div className="settings-form-grid">
              <label className="field">
                <span>Proxy</span>
                <input
                  value={asText(values.HELIX_PROXY)}
                  onChange={(event) => setValue("HELIX_PROXY", event.target.value)}
                />
              </label>
              <label className="field">
                <span>Browser</span>
                <select
                  value={asText(values.HELIX_BROWSER || "chrome")}
                  onChange={(event) => setValue("HELIX_BROWSER", event.target.value)}
                >
                  <option value="chrome">Chrome</option>
                  <option value="edge">Edge</option>
                </select>
              </label>
              <label className="field">
                <span>SSL verify</span>
                <select
                  value={normalizeBool(values.HELIX_SSL_VERIFY, true) ? "true" : "false"}
                  onChange={(event) => setValue("HELIX_SSL_VERIFY", event.target.value)}
                >
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              </label>
              <label className="field">
                <span>Modo sesión Helix</span>
                <select
                  value={normalizeCookieSource(values.HELIX_COOKIE_SOURCE, "browser")}
                  onChange={(event) => setValue("HELIX_COOKIE_SOURCE", event.target.value)}
                >
                  <option value="browser">Browser (lectura local de sesión)</option>
                  <option value="manual">Manual (sin leer cookies del navegador)</option>
                </select>
              </label>
              <label className="field field-wide">
                <span>Helix Dashboard URL</span>
                <input
                  value={asText(values.HELIX_DASHBOARD_URL)}
                  onChange={(event) => setValue("HELIX_DASHBOARD_URL", event.target.value)}
                />
              </label>
              <label className="field field-wide">
                <span>Cuadro de mando de incidencias Helix</span>
                <input
                  value={asText(values.HELIX_ARSQL_DASHBOARD_URL)}
                  onChange={(event) => setValue("HELIX_ARSQL_DASHBOARD_URL", event.target.value)}
                />
              </label>
              {normalizeCookieSource(values.HELIX_COOKIE_SOURCE, "browser") !== "browser" ? (
                <label className="field field-wide">
                  <span>Cookie Helix manual (opcional)</span>
                  <input
                    type="password"
                    value={asText(values.HELIX_COOKIE_HEADER)}
                    onChange={(event) => setValue("HELIX_COOKIE_HEADER", event.target.value)}
                  />
                </label>
              ) : null}
            </div>
          </section>

          <section className="panel-card page-stack">
            <h3>Excel de Fuentes Helix</h3>
            <p className="inline-caption">
              Descarga la configuración actual o carga un Excel para reemplazar la tabla de fuentes.
            </p>
            <div className="settings-actions-row">
              <button
                type="button"
                className="secondary-button"
                disabled={helixExcelBusy}
                onClick={() => void saveHelixSourcesExcel()}
              >
                Descargar Excel
              </button>
              <label className={cn("secondary-button", "file-upload-button", helixExcelBusy && "is-disabled")}>
                {helixExcelBusy ? "Cargando..." : "Cargar Excel"}
                <input
                  key={helixExcelInputKey}
                  type="file"
                  accept=".xlsx"
                  disabled={helixExcelBusy}
                  onChange={(event) =>
                    void importHelixSourcesExcel(event.target.files?.[0] ?? null)
                  }
                />
              </label>
            </div>
          </section>

          <SourceTable
            title="Fuentes Helix por país"
            caption="Alias y filtros de servicio por fuente. La conexión Helix se define arriba."
            rows={helixRows}
            countries={countries}
            isJira={false}
            onChange={setHelixRows}
            onAddRow={() => setHelixRows([...helixRows, emptyHelixRow(countries[0] ?? "")])}
          />

          <section className="panel-card page-stack">
            <div className="settings-actions-row">
              <button
                type="button"
                className="action-button"
                disabled={saveSettings.isPending}
                onClick={() => void saveHelix()}
              >
                {saveSettings.isPending ? "Guardando..." : "Guardar configuración"}
              </button>
            </div>
          </section>
        </section>
      ) : null}

      {activeTab === "rollups" ? (
        <section className="page-stack">
          <section className="panel-card page-stack">
            <h3>Orígenes agregados por país</h3>
            <p className="inline-caption">
              Esta selección se usa en Vista País, Insights quincenal y el informe de seguimiento del periodo.
            </p>
            <p className="inline-caption">
              Igual que en Streamlit, aquí eliges todos los orígenes agregados necesarios por país.
            </p>
            <div className="rollup-country-stack">
              {countries.map((country) => {
                const countrySources = configuredSourcesByCountry.get(country) ?? [];
                const selectedIds = draft.countryRollupSources[country] ?? [];
                return (
                  <RollupSourceSelector
                    key={country}
                    country={country}
                    sources={countrySources}
                    selectedIds={selectedIds}
                    onChange={(nextIds) =>
                      setDraft({
                        ...draft,
                        countryRollupSources: {
                          ...draft.countryRollupSources,
                          [country]: nextIds
                        }
                      })
                    }
                  />
                );
              })}
            </div>
          </section>

          <section className="panel-card page-stack">
            <div className="settings-actions-row">
              <button
                type="button"
                className="action-button"
                disabled={saveSettings.isPending}
                onClick={() => void saveRollups()}
              >
                {saveSettings.isPending ? "Guardando..." : "Guardar configuración"}
              </button>
            </div>
          </section>
        </section>
      ) : null}

      {activeTab === "contact-center-pyme" ? (
        <Suspense fallback={<section className="panel empty-panel">Cargando configuración...</section>}>
          <ContactCenterPymePage countries={countries} />
        </Suspense>
      ) : null}
      {activeTab === "cache" ? (
        <section className="page-stack">
          <section className="panel-card page-stack">
            <h3>Caches</h3>
            <p className="inline-caption">
              Resetea caches persistentes de la aplicación sin tocar la configuración.
            </p>
            <div className="summary-list">
              {(cache.data ?? []).map((row) => (
                <article className="summary-item" key={row.cache_id}>
                  <div>
                    <strong>{row.label}</strong>
                    <span>
                      {row.records} registros · {row.path}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={resetCache.isPending}
                    onClick={async () => {
                      await resetCache.mutateAsync(row.cache_id);
                      setFlashMessage(`Cache ${row.label} reseteada.`);
                      queryClient.invalidateQueries({ queryKey: ["cache-inventory"] });
                    }}
                  >
                    Resetear
                  </button>
                </article>
              ))}
            </div>
          </section>
        </section>
      ) : null}

      {activeTab === "telemetry" ? (
        <section className="page-stack">
          <section className="panel-card page-stack">
            <div className="content-heading">
              <div>
                <h3>Diagnóstico de rendimiento</h3>
                <p>
                  Métricas locales de tiempos y errores del backend y del navegador durante
                  el periodo seleccionado.
                </p>
              </div>
              <div className="settings-actions-row">
                <label className="field">
                  <span>Periodo</span>
                  <select
                    value={telemetryDays}
                    onChange={(event) => setTelemetryDays(Number(event.target.value))}
                  >
                    <option value={7}>7 días</option>
                    <option value={30}>30 días</option>
                    <option value={90}>90 días</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="action-button"
                  disabled={telemetryExportBusy}
                  onClick={() => void downloadTelemetryExport()}
                >
                  {telemetryExportBusy ? "Preparando..." : "Descargar para Codex"}
                </button>
              </div>
            </div>

            {telemetrySummary.isLoading ? (
              <p className="inline-caption">Calculando telemetría...</p>
            ) : telemetrySummary.isError ? (
              <p className="inline-caption">No se pudo cargar el resumen de telemetría.</p>
            ) : (
              <div className="overview-kpi-grid">
                <article className="metric-card">
                  <span>Eventos</span>
                  <strong>{telemetrySummary.data?.eventCount ?? 0}</strong>
                  <small>Backend y frontend</small>
                </article>
                <article className="metric-card">
                  <span>Errores</span>
                  <strong>{telemetrySummary.data?.errorCount ?? 0}</strong>
                  <small>Respuestas y fallos de cliente</small>
                </article>
                <article className="metric-card">
                  <span>Duración media</span>
                  <strong>{Math.round(telemetrySummary.data?.averageDurationMs ?? 0)} ms</strong>
                  <small>Solo mediciones con duración</small>
                </article>
                <article className="metric-card">
                  <span>Percentil 95</span>
                  <strong>{Math.round(telemetrySummary.data?.p95DurationMs ?? 0)} ms</strong>
                  <small>Cola lenta observada</small>
                </article>
              </div>
            )}
          </section>

          {(telemetrySummary.data?.operations.length ?? 0) > 0 ? (
            <section className="panel-card page-stack">
              <h3>Operaciones más lentas</h3>
              <div className="summary-list">
                {[...(telemetrySummary.data?.operations ?? [])]
                  .sort((left, right) => right.p95DurationMs - left.p95DurationMs)
                  .slice(0, 8)
                  .map((operation) => (
                    <article
                      className="summary-item"
                      key={`${operation.layer}-${operation.name}-${operation.route}`}
                    >
                      <div>
                        <strong>{operation.route || operation.name}</strong>
                        <span>
                          {operation.layer} · {operation.count} muestras · {operation.errorCount} errores
                        </span>
                      </div>
                      <strong>p95 {Math.round(operation.p95DurationMs)} ms</strong>
                    </article>
                  ))}
              </div>
            </section>
          ) : null}

          <section className="panel-card page-stack">
            <h3>Privacidad y consumo</h3>
            <p className="inline-caption">
              La telemetría permanece en este equipo, usa un fichero acotado y escrituras por lotes.
              No guarda contenido de incidencias, credenciales, identidad del usuario ni rutas
              locales. Solo se comparte cuando pulsas la descarga.
            </p>
          </section>
        </section>
      ) : null}
      </section>
    </section>
  );
}
