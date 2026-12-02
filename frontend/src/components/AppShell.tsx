import { useEffect, useRef, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from "@tanstack/react-query";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useDashboardParams } from "../hooks/useDashboardParams";
import {
  fetchJson,
  normalizeSettingsPayload,
  putJson,
  type BootstrapPayload,
  type IntelligencePayload,
  type SettingsPayload,
  type WorkspaceData
} from "../lib/api";
import { cn } from "../lib/cn";
import { DashboardFilters, type FilterField } from "./DashboardFilters";
import "../lib/marketAssets.js";
import "../lib/responsive.js";

const dashboardTabs = [
  ["overview", "Resumen"],
  ["insights", "Insights"],
  ["trends", "Tendencias"],
  ["issues", "Issues"],
  ["kanban", "Kanban"],
  ["notes", "Notas"]
] as const;

export type ShellContextValue = {
  bootstrap?: BootstrapPayload;
  workspace?: WorkspaceData;
  workspaceLoading: boolean;
  workspaceRefreshing: boolean;
  workspaceReady: boolean;
  dashboardState: ReturnType<typeof useDashboardParams>;
  themeMode: "light" | "dark";
  setInsightFilterData: (data: IntelligencePayload | undefined) => void;
};

export function AppShell() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const dashboardState = useDashboardParams("overview");
  const defaultsBootstrapped = useRef(false);
  const navigationRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (navigationRef.current) return window.RadarResponsive.bindNavigation(navigationRef.current);
  }, []);
  const [themeMode, setThemeMode] = useState<"light" | "dark">("light");
  const [insightFilterData, setInsightFilterData] = useState<IntelligencePayload>();

  const bootstrap = useQuery({
    queryKey: [
      "bootstrap-shell",
      dashboardState.params.country,
      dashboardState.params.sourceId,
      dashboardState.params.scopeMode,
      dashboardState.params.contactCenter
    ],
    queryFn: () =>
      fetchJson<BootstrapPayload>("/api/bootstrap", {
        country: dashboardState.params.country,
        sourceId: dashboardState.params.sourceId,
        scopeMode: dashboardState.params.scopeMode,
        contactCenter: dashboardState.params.contactCenter
      }),
    staleTime: 45_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    placeholderData: keepPreviousData
  });

  const workspace = bootstrap.data?.workspace;
  const workspaceLoading = bootstrap.isLoading && !bootstrap.data;
  const workspaceRefreshing = bootstrap.isFetching;
  const isDashboard = location.pathname === "/dashboard";
  const isReports = location.pathname === "/reports";
  const isSettings = location.pathname === "/settings";
  const heroTitle = bootstrap.data?.appTitle?.trim() || "Cuadro de mando de incidencias";

  const persistTheme = useMutation({
    mutationFn: async (nextTheme: "light" | "dark") => {
      const settings = normalizeSettingsPayload(
        await fetchJson<SettingsPayload>("/api/settings")
      );
      const currentTheme = String(settings.values?.THEME ?? "").trim().toLowerCase();
      if (currentTheme === nextTheme) {
        return settings;
      }
      return normalizeSettingsPayload(
        await putJson<SettingsPayload>("/api/settings", {
          ...settings,
          values: {
            ...settings.values,
            THEME: nextTheme
          }
        })
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["bootstrap-shell"] });
    }
  });

  useEffect(() => {
    setThemeMode(bootstrap.data?.theme === "dark" ? "dark" : "light");
  }, [bootstrap.data?.theme]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
  }, [themeMode]);

  useEffect(() => {
    document.title = heroTitle;
  }, [heroTitle]);


  useEffect(() => {
    if (!workspace || !bootstrap.data || bootstrap.isPlaceholderData) {
      return;
    }
    const patch: Record<string, string | string[]> = {};
    if (dashboardState.params.country !== workspace.selectedCountry) {
      patch.country = workspace.selectedCountry;
    }
    if (dashboardState.params.sourceId !== workspace.selectedSourceId) {
      patch.sourceId = workspace.selectedSourceId;
    }
    if (dashboardState.params.scopeMode !== workspace.scopeMode) {
      patch.scopeMode = workspace.scopeMode;
    }
    if (
      !defaultsBootstrapped.current &&
      !new URLSearchParams(location.search).has("status") &&
      bootstrap.data.defaultFilters.status.length > 0
    ) {
      patch.status = bootstrap.data.defaultFilters.status;
    }
    if (
      !defaultsBootstrapped.current &&
      !new URLSearchParams(location.search).has("priority") &&
      bootstrap.data.defaultFilters.priority.length > 0
    ) {
      patch.priority = bootstrap.data.defaultFilters.priority;
    }
    if (
      !defaultsBootstrapped.current &&
      !new URLSearchParams(location.search).has("assignee") &&
      bootstrap.data.defaultFilters.assignee.length > 0
    ) {
      patch.assignee = bootstrap.data.defaultFilters.assignee;
    }
    defaultsBootstrapped.current = true;
    if (Object.keys(patch).length > 0) {
      dashboardState.update(patch);
    }
  }, [
    bootstrap.data,
    dashboardState,
    dashboardState.params.assignee.length,
    dashboardState.params.country,
    dashboardState.params.priority.length,
    dashboardState.params.scopeMode,
    dashboardState.params.sourceId,
    dashboardState.params.status.length,
    workspace
  ]);

  function navigateWithParams(pathname: string, patch: Record<string, string> = {}) {
    const next = dashboardState.buildNextSearch(patch);
    navigate(
      {
        pathname,
        search: next.size > 0 ? `?${next.toString()}` : ""
      },
      { replace: true }
    );
  }

  function handleScopeChange(patch: Record<string, string>) {
    dashboardState.update({
      ...patch,
      ...(patch.country && !bootstrap.data?.contactCenterEnabledCountries.includes(patch.country) ? { contactCenter: "PYME" as const } : {}),
      issuePage: "1",
      notesIssueKey: ""
    });
  }

  function handleThemeToggle() {
    const nextTheme = themeMode === "dark" ? "light" : "dark";
    setThemeMode(nextTheme);
    persistTheme.mutate(nextTheme);
  }

  const countryOptions = workspace?.countries ?? [];
  const sourceOptions = workspace?.sources ?? [];
  const selectedCountryValue = workspace?.selectedCountry ?? "";
  const contactCenterEnabled = Boolean(bootstrap.data?.contactCenterEnabledCountries?.includes(selectedCountryValue));
  const isCountryRollupActive = Boolean(workspace?.hasCountryRollup) && workspace?.scopeMode === "country";
  const params = dashboardState.params;
  const workspaceReady = Boolean(workspace?.selectedCountry && workspace.selectedSourceId) &&
    workspace?.selectedCountry === params.country && workspace?.selectedSourceId === params.sourceId &&
    workspace?.scopeMode === params.scopeMode && !workspaceRefreshing && !bootstrap.isError && !bootstrap.isPlaceholderData;
  const dataFiltersEnabled = isDashboard && params.panel !== "notes";
  const filterWorkspace = useQuery({
    queryKey: ["dashboard-filter-workspace", params.country, params.sourceId, params.scopeMode, params.contactCenter],
    queryFn: () => fetchJson<WorkspaceData>("/api/workspace", {
      country: params.country, sourceId: params.sourceId, scopeMode: params.scopeMode, contactCenter: params.contactCenter
    }),
    enabled: dataFiltersEnabled && Boolean(params.country) && !workspaceRefreshing,
    staleTime: 45_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const filterOptions = filterWorkspace.data?.filterOptions;
  const choices = (values: string[]) => values.map(value => ({ value, label: value }));
  const scopeOptions = sourceOptions.map(source => ({ value: source.source_id, label: `${source.alias} · ${String(source.source_type || "").toUpperCase()}` }));
  const selectedScope = workspace?.selectedSourceId ?? "";
  const isInsights = isDashboard && params.panel === "insights";
  const isTrends = isDashboard && params.panel === "trends";
  const combo = isInsights ? insightFilterData?.functionality.combo : undefined;
  const activeInsightTab = insightFilterData?.tabs.find(item => item.id === params.insightsTab)?.id ?? insightFilterData?.tabs[0]?.id ?? params.insightsTab;
  const functionalityVisible = Boolean(combo && activeInsightTab === "functionality");
  const trend = params.trendChart || bootstrap.data?.dashboardDefaults.defaultTrendChartId || "";
  const fields: FilterField[] = [
    { name: "scopeMode", label: "Vista", options: [{ value: "source", label: "Por origen" }, { value: "country", label: "Agregada" }], hidden: !workspace?.hasCountryRollup },
    { name: "scope", label: "Origen", options: scopeOptions, hidden: !scopeOptions.length },
    { name: "contactCenter", label: "Contact center", options: choices(["PYME", "BEI"]), hidden: !contactCenterEnabled },
    { name: "status", label: "Estado", multiple: true, options: choices(filterOptions?.status ?? []), hidden: !dataFiltersEnabled },
    { name: "priority", label: "Priority", multiple: true, options: choices(filterOptions?.priority ?? []), hidden: !dataFiltersEnabled },
    { name: "functionality", label: "Funcionalidad", multiple: true, options: choices(filterOptions?.functionality ?? []), hidden: !dataFiltersEnabled },
    { name: "assignee", label: "Asignado", multiple: true, options: choices(filterOptions?.assignee ?? []), hidden: !dataFiltersEnabled },
    { name: "issueLikeQuery", label: `Buscar similares por ${params.issueSortCol}`, input: "search", options: [], hidden: !dataFiltersEnabled },
    { name: "quincenalScope", label: "Quincenal", options: choices(filterOptions?.quincenal ?? ["Todas"]), hidden: !dataFiltersEnabled },
    { name: "trendChart", label: "Gráfico", options: (bootstrap.data?.chartsCatalog ?? []).map(item => ({ value: item.id, label: item.label })), hidden: !isTrends },
    { name: "insightsTab", label: "Lectura", options: (insightFilterData?.tabs ?? []).map(item => ({ value: item.id, label: item.label })), hidden: !isInsights || !insightFilterData },
    { name: "insightsViewMode", label: "Vista de funcionalidades", options: combo?.viewModeOptions ?? [], hidden: !functionalityVisible },
    { name: "insightsStatus", label: "Estado de funcionalidades", multiple: true, options: choices(combo?.statusOptions ?? []), hidden: !functionalityVisible },
    { name: "insightsPriority", label: "Prioridad de funcionalidades", multiple: true, options: choices(combo?.priorityOptions ?? []), hidden: !functionalityVisible },
    { name: "insightsFunctionality", label: "Funcionalidades de la lectura", multiple: true, options: choices(combo?.functionalityOptions ?? []), hidden: !functionalityVisible }
  ];
  const applied = { scopeMode: isCountryRollupActive ? "country" : "source", scope: selectedScope, contactCenter: params.contactCenter, status: params.status, priority: params.priority,
    functionality: params.functionality, assignee: params.assignee, issueLikeQuery: params.issueLikeQuery, quincenalScope: params.quincenalScope,
    trendChart: trend, insightsTab: activeInsightTab, insightsViewMode: combo?.viewMode ?? params.insightsViewMode,
    insightsStatus: combo?.selectedStatuses ?? params.insightsStatus, insightsPriority: combo?.selectedPriorities ?? params.insightsPriority,
    insightsFunctionality: combo?.selectedFunctionalities ?? params.insightsFunctionality };
  const all = { ...applied, scopeMode: workspace?.hasCountryRollup ? "country" : "source", contactCenter: "PYME", status: [], priority: [], functionality: [], assignee: [], issueLikeQuery: "", quincenalScope: "Todas", insightsStatus: [], insightsPriority: [], insightsFunctionality: [] };
  const initial = { ...all, ...bootstrap.data?.defaultFilters, trendChart: bootstrap.data?.dashboardDefaults.defaultTrendChartId || trend, insightsTab: "evolution", insightsViewMode: "acumulada" };
  function commitFilters(values: RadarFilterValues, action?: string) {
    if (!workspaceReady) return;
    const countryRollup = values.scopeMode === "country" && workspace?.hasCountryRollup;
    const source = countryRollup ? selectedScope : String(values.scope);
    if (!sourceOptions.some(option => option.source_id === source)) return;
    const nextInsightMode = String(values.insightsViewMode);
    const statusChanged = JSON.stringify(values.insightsStatus) !== JSON.stringify(applied.insightsStatus);
    const manual = action === "restore" ? "" : action === "all" || statusChanged ? "1" : params.insightsStatusManual;
    const insightPatch = isInsights ? {
      insightsTab: String(values.insightsTab || params.insightsTab),
      ...(functionalityVisible || action === "restore" || action === "all" ? {
        insightsViewMode: nextInsightMode,
        insightsStatus: manual ? values.insightsStatus as string[] : [],
        insightsPriority: values.insightsPriority as string[],
        insightsFunctionality: values.insightsFunctionality as string[], insightsStatusManual: manual
      } : {})
    } : {};
    dashboardState.update({
      ...insightPatch,
      ...(isTrends ? { trendChart: String(values.trendChart || trend) } : {}),
      scopeMode: countryRollup ? "country" : "source", sourceId: source,
      contactCenter: contactCenterEnabled && values.contactCenter === "BEI" ? "BEI" : "PYME",
      ...(dataFiltersEnabled ? { status: values.status as string[], priority: values.priority as string[], functionality: values.functionality as string[], assignee: values.assignee as string[], issueLikeQuery: String(values.issueLikeQuery ?? ""), quincenalScope: String(values.quincenalScope) } : {}),
      issuePage: "1", notesIssueKey: ""
    });
  }
  const descriptions: Record<string, string> = {
    overview: "Visión global de las incidencias, su estado y evolución.",
    insights: "Lectura ejecutiva de la evolución, funcionalidades e incidencias.",
    trends: "Evolución y distribución de las incidencias en el tiempo.",
    issues: "Consulta y seguimiento del detalle de las incidencias.",
    kanban: "Seguimiento de las incidencias por estado.",
    notes: "Consulta y gestión de las notas de seguimiento.",
    settings: "Preferencias y configuración del radar.",
    reports: "Generación de informes del alcance seleccionado."
  };
  const active = isDashboard ? params.panel : isReports ? "reports" : "settings";
  const title = dashboardTabs.find(([key]) => key === active)?.[1] ?? ({ settings: "Administración", reports: "Informes" } as Record<string,string>)[active] ?? "Resumen";
  const brand = window.RadarBrand;
  const icon = (key: string) => brand.icons[key] ? <span className="icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: brand.icons[key] }} /> : <span className="icon" aria-hidden="true"><img src={`/brand/icons/${key === "kanban" ? "spherica-database" : key === "reports" ? "presentation" : "digital-press"}.svg`} alt="" /></span>;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="bbva-logo" role="img" aria-label="BBVA Banca de Empresas e Instituciones" /><span className="brand-product">{heroTitle}</span></div>
        <div className="bia-brand"><img src={brand.bia} alt=""/><span>Banca Inteligente<br/>y Autónoma</span></div>
      </header>
      <nav className="main-nav" aria-label="Secciones" ref={navigationRef}>
        {dashboardTabs.slice(0, 4).map(([panel, label]) => (
          <button key={panel} type="button" className={cn("nav-button", isDashboard && params.panel === panel && "active")} aria-current={isDashboard && params.panel === panel ? "page" : undefined} onClick={() => navigateWithParams("/dashboard", { panel })}>
            {icon(panel)}<span>{label}</span>
          </button>
        ))}
        <button className="nav-button nav-more" type="button" aria-expanded="false" aria-controls="navSecondary"><span className="icon" aria-hidden="true">⋯</span><span>Más</span></button>
        <div id="navSecondary" className="nav-secondary">
        {dashboardTabs.slice(4).map(([panel, label]) => (
          <button key={panel} type="button" className={cn("nav-button", isDashboard && params.panel === panel && "active")} aria-current={isDashboard && params.panel === panel ? "page" : undefined} onClick={() => navigateWithParams("/dashboard", { panel })}>
            {icon(panel)}<span>{label}</span>
          </button>
        ))}
        <button type="button" className={cn("nav-button nav-utility-start", isReports && "active")} aria-current={isReports ? "page" : undefined} onClick={() => navigateWithParams("/reports", { reportMode: isCountryRollupActive ? "period" : "executive" })}>{icon("reports")}<span>Informes</span></button>
        <button type="button" className="nav-button nav-theme-toggle" title={themeMode === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro"} aria-label={themeMode === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro"} onClick={handleThemeToggle}><span className="icon"><img src={themeMode === "dark" ? "/brand/icons/sun.svg" : "/brand/icons/moon.svg"} alt=""/></span></button>
        <button id="admin-nav" type="button" className={cn("nav-button", isSettings && "active")} aria-current={isSettings ? "page" : undefined} onClick={() => navigateWithParams("/settings")}>
          {icon("settings")}<span>Administración</span>
        </button>
        </div>
      </nav>
      <main>
        <section className="section-head" aria-busy={workspaceRefreshing}>
          <div><span className="section-kicker">Bug Resolution Radar</span><h2>{icon(active)} {title}</h2><p>{descriptions[active]}</p></div>
          {!isSettings && workspaceRefreshing && <p className="data-freshness" role="status">Actualizando alcance…</p>}
          {dataFiltersEnabled && filterWorkspace.isError && <p role="alert">No se pudieron cargar las opciones de filtro. <button className="button" type="button" onClick={() => void filterWorkspace.refetch()}>Reintentar</button></p>}
          {!isSettings && scopeOptions.length > 0 && <DashboardFilters fields={fields} applied={applied} initial={initial} all={all} onChange={commitFilters} alwaysChips={["scopeMode", "scope", "contactCenter", "trendChart", "insightsTab", "insightsViewMode"]} excludeWhen={{ scope: values => values.scopeMode === "country" }} disabled={!workspaceReady || (dataFiltersEnabled && !filterWorkspace.isSuccess)} />}
        </section>
        {!isSettings && <div className="geography-tabs" role="group" aria-label="Geografías">
          {countryOptions.map(country => {
            const flag = window.RadarBrandCountry(country.country);
            return <button key={country.country} type="button" className="geography-tab" aria-pressed={selectedCountryValue === country.country} disabled={workspaceLoading || workspaceRefreshing} onClick={() => { if (country.country !== selectedCountryValue) handleScopeChange({ country: country.country, sourceId: "", scopeMode: "country" }); }}>{flag && <img className="radar-flag" src={flag} alt=""/>}{country.country}</button>;
          })}
        </div>}
        {bootstrap.isError ? <section className="inline-notice inline-notice-error" role="alert"><p>No se pudieron cargar los países y datos: {bootstrap.error.message}</p><button className="secondary-button" type="button" onClick={() => void bootstrap.refetch()}>Reintentar</button></section> : null}
        <Outlet context={{ bootstrap: bootstrap.data, workspace, workspaceLoading, workspaceRefreshing, workspaceReady, dashboardState, themeMode, setInsightFilterData } satisfies ShellContextValue} />
      </main>
      <footer className="footer"><span><strong>Bug Resolution Radar</strong> · BBVA Banca de Empresas e Instituciones · Análisis y seguimiento de incidencias</span><span>Aplicación local</span></footer>
    </div>
  );
}
