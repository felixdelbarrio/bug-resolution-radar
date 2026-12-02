#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APPS_SCRIPT = resolve(ROOT, "apps-script");

function source(name) {
  return readFileSync(resolve(APPS_SCRIPT, name), "utf8");
}

function bootstrapMarkup() {
  const markup = new vm.Script(
    `${source("00_Config.gs")}\n${source("99_Core.gs")}\n${source("60_WebApp.gs")}\n_clientBootstrapMarkup_('')`
  ).runInNewContext({});
  return markup + '<script>window.__RADAR_LOCAL__=true;</script>';
}

function localRuntimeMarkup() {
  const scope = {
    scopeKey: "espana::jira:espana:core",
    scopeLabel: "España · Agregado",
    scopeMode: "country",
    country: "España",
    sourceIds: ["jira:espana:core"],
    dataVersion: "local-contract-v3",
    snapshotId: "local-snapshot",
    activatedAt: "2026-07-28T10:00:00Z"
  };
  const chartCatalog = [
    ["timeseries", "Evolución (últimos 90 días)"],
    ["age_buckets", "Distribución antigüedad"],
    ["open_status_bar", "Issues por Estado"],
    ["open_priority_pie", "Issues abiertos por prioridad"],
    ["resolution_hist", "Días abiertas por prioridad"]
  ].map(([id, title]) => ({ id, title, subtitle: "Snapshot local v3", group: "Local" }));
  const figure = {
    data: [{ type: "bar", x: ["Open", "In progress"], y: [8, 5], name: "Issues" }],
    layout: { showlegend: false }
  };
  const issue = {
    issue_uid: "jira:espana:core::RADAR-101",
    key: "RADAR-101",
    summary: "Incidencia de ejemplo para validar la WebApp",
    description: "Dato contractual simulado; GPC no recalcula reglas de negocio.",
    status: "Open",
    priority: "High",
    assignee: "Equipo Radar",
    country: "España",
    source_alias: "Core",
    url: "https://jira.example.com/browse/RADAR-101"
  };
  const overview = {
    stats: { issues_total: 13, issues_open: 8, issues_closed: 5, mean_resolution_days: "3.2d" },
    overviewKpis: [
      { label: "Issues totales", value: "13", detail: "Snapshot local" },
      { label: "Abiertas", value: "8", detail: "Estados no finalistas" },
      { label: "Cerradas", value: "5", detail: "Acumulado" }
    ],
    focusCards: [],
    statusPriorityMatrix: {
      title: "Matriz Estado x Priority",
      total: 8,
      priorities: [{ priority: "High", count: 5 }, { priority: "Medium", count: 3 }],
      rows: [
        {
          status: "Open",
          count: 8,
          cells: [{ priority: "High", count: 5 }, { priority: "Medium", count: 3 }]
        }
      ]
    },
    charts: [
      { id: "timeseries", title: chartCatalog[0].title, subtitle: "Snapshot local", figure },
      { id: "open_priority_pie", title: chartCatalog[3].title, subtitle: "Snapshot local", figure },
      { id: "resolution_hist", title: chartCatalog[4].title, subtitle: "Snapshot local", figure }
    ],
    row_count: 13,
    open_row_count: 8
  };
  const common = {
    materialized: true,
    immutable: true,
    dataVersion: scope.dataVersion,
    scopeVersion: scope.dataVersion,
    scopeKey: scope.scopeKey,
    page: 1,
    pageSize: 50
  };
  const dashboard = (request = {}) => {
    if (request.view === "insights") {
      const activeTab = request.insightsId || "evolution";
      const insights = {
        tabs: [
          { id: "evolution", label: "Evolución" },
          { id: "summary", label: "Resumen" },
          { id: "functionality", label: "Funcionalidad" },
          { id: "duplicates", label: "Duplicados" },
          { id: "rootCauseEvolutives", label: "Evolutivos causas raíces" },
          { id: "finalistDiscrepancies", label: "Discrepancias finalistas" },
          { id: "people", label: "Personas" }
        ],
        activeTab
      };
      if (activeTab === "evolution") insights.executionEvolution = {
        hasData: true,
        referenceDate: "2026-07-28",
        year: 2026,
        executive: {
          tone: "positive",
          title: "Backlog reducido en 7 durante la quincena",
          summary: "Se cerraron 71 incidencias y se crearon 64; el backlog pasa de 78 a 71. En el año, disminuye en 18, de 89 a 71. No hay incidencias abiertas de criticidad alta o muy alta.",
          focus: ["Antigüedad: 9 abiertas superan 30 días (-3 vs quincena previa)."]
        },
        annual: {
          label: "Evolución 2026",
          kpis: [
            { id: "backlog", label: "Backlog", current: 71, previous: 89, delta: -18, unit: "count", tone: "positive" },
            { id: "created", label: "Creadas", current: 462, previous: null, delta: null, unit: "count", tone: "neutral" },
            { id: "closed", label: "Cerradas", current: 480, previous: null, delta: null, unit: "count", tone: "neutral" },
            { id: "critical", label: "Criticidad alta", current: 0, previous: null, delta: null, unit: "count", tone: "neutral" }
          ]
        },
        fortnight: {
          current: { label: "15-28 JUL", backlogStart: 78, backlogEnd: 71 },
          previous: { label: "01-14 JUL", backlogStart: 82, backlogEnd: 78 },
          kpis: [
            { id: "backlog", label: "Backlog al cierre", current: 71, previous: 78, delta: -7, unit: "count", tone: "positive" },
            { id: "created", label: "Creadas", current: 64, previous: 60, delta: 4, unit: "count", tone: "negative" },
            { id: "closed", label: "Cerradas", current: 71, previous: 64, delta: 7, unit: "count", tone: "positive" },
            { id: "resolution", label: "Resolución media", current: 16.1, previous: 25.6, delta: -9.5, unit: "days", tone: "positive" }
          ]
        },
        period: {
          label: "15-28 JUL",
          summary: "La capacidad de cierre supera la entrada y reduce el backlog en 7 incidencias.",
          focus: ["Antigüedad: 9 abiertas superan 30 días (-3 vs quincena previa)."]
        },
        timeline: [
          { start: "2026-07-01", label: "01-14 JUL", backlogEnd: 78, backlogDelta: -4, created: 60, closed: 64, aged30Open: 12 },
          { start: "2026-07-15", label: "15-28 JUL", backlogEnd: 71, backlogDelta: -7, created: 64, closed: 71, aged30Open: 9 }
        ],
        learning: { comparison: ["Evolución favorable vs última medición: Backlog abierto baja de 78 a 71 (-7)."] }
      };
      if (activeTab === "summary") insights.periodSummary = {
        caption: "España · Periodo 15/07 - 28/07/2026",
        cards: [
          {
            cardId: "new_now", kicker: "Insights · Creadas", metric: "64",
            detail: "Δ +6,7% vs quincena previa", label: "Creadas en la quincena actual",
            tone: "flow", delta: { displayKind: "improving" }, issues: [issue]
          },
          {
            cardId: "closed_now", kicker: "Insights · Cerradas", metric: "71",
            detail: "Δ -13,4% vs quincena previa", label: "Cerradas en la quincena",
            tone: "warning", delta: { displayKind: "worsening" }, issues: [issue]
          },
          {
            cardId: "resolution_now", kicker: "Insights · Resolución", metric: "16.1d",
            detail: "Δ -37,1% vs quincena previa", label: "Resolución de cerradas",
            tone: "flow", delta: { displayKind: "improving" }, issues: [issue]
          }
        ],
        groups: [{
          label: "Creadas en la quincena actual", count: 64, helpText: "quincena actual",
          tone: "flow", items: [issue]
        }], showOpenSplit: false, sourceBreakdown: []
      };
      if (activeTab === "functionality") insights.functionality = {
        chart: { title: "Incidencias por funcionalidad", subtitle: "Vista acumulada", figure },
        topics: [{
          topic: "Pagos", color: "#0C6DFF", count: 1, pct: 12.5,
          dominantStatus: "Open", dominantPriority: "High",
          brief: "Concentración operativa localizada.",
          flow: { createdCount: 2, resolvedCount: 1, pctDelta: 0.1, direction: "worsening", windowDays: 30 },
          rootCauses: [{ label: "Integración", count: 1 }], issues: [issue]
        }],
        tip: "Contenido materializado por escritorio."
      };
      if (activeTab === "duplicates") insights.duplicates = {
        brief: "Posibles duplicados del snapshot.",
        titleGroups: [{ summary: "Error al confirmar operación", count: 1, issues: [issue] }],
        heuristicGroups: [{ summary: "Coincidencia semántica", count: 1, dominantStatus: "Open", dominantPriority: "High", issues: [issue] }]
      };
      if (["rootCauseEvolutives", "finalistDiscrepancies"].includes(activeTab)) insights[activeTab] = {
        kpis: [{ label: "JIRA pendientes", value: "1", detail: "Snapshot local" }],
        groups: [{
          helixId: "INC0001", helixUrl: "https://example.com/helix/INC0001", helixStatus: "Closed",
          helixText: "Incidencia Helix de ejemplo", jiraCount: 1,
          issues: [{ ...issue, openDays: 18, matchedLabels: ["causa-raiz"], note: "Seguimiento local" }]
        }], totalRows: 1, truncated: false
      };
      if (activeTab === "people") insights.people = { cards: [{
        assignee: "Equipo Radar", openCount: 1, sharePct: 12.5,
        statusBreakdown: [{ status: "Open", count: 1 }],
        risk: { label: "Alto", flowRiskPct: 75, criticalRiskPct: 50 },
        pushPct: 42, blockedCount: 1, aging: { value: "18d", caption: "Issue más antigua" },
        recommendations: ["Priorizar desbloqueo"], oldestIssues: [issue]
      }] };
      return {
        ...common,
        insights
      };
    }
    if (request.view === "trends") {
      const selected = chartCatalog.find((item) => item.id === request.chartId) || chartCatalog[0];
      return {
        ...common,
        trends: {
          chartCatalog,
          selectedChartId: selected.id,
          chart: { ...selected, figure },
          metrics: [{ label: "Issues", value: "13" }],
          cards: [{ title: "Racional local", body: "Contenido materializado por escritorio.", issues: [issue] }],
          executiveTip: "El simulador valida presentación e interacción, no servicios de Google."
        }
      };
    }
    if (request.view === "issues") {
      return { ...common, totalRows: 1, totalPages: 1, rows: [issue] };
    }
    return { ...common, ...overview };
  };
  const argentina = {
    ...scope, scopeKey: "argentina::*", scopeLabel: "Argentina · Agregado",
    country: "Argentina", sourceIds: ["helix:argentina:core", "helix:argentina:senda"],
    snapshotId: "local-argentina", dataVersion: "local-argentina-v4",
    contactCenterEnabled: true,
    contactCenterReportUrls: { PYME: "https://docs.google.com/presentation/d/local-pyme/edit", BEI: "https://docs.google.com/presentation/d/local-bei/edit" }
  };
  const argentinaSource = {
    ...argentina, scopeKey: "argentina::helix:argentina:core", scopeLabel: "Argentina · Core", scopeMode: "source",
    sourceIds: ["helix:argentina:core"], snapshotId: "local-argentina-core"
  };
  const bootstrap = {
    app: {
      name: "Bug Resolution Radar · WebApp local",
      version: "2026.08.19.6",
      contractVersion: "6.0.0",
      semanticContract: "desktop-authoritative-v4",
      dataVersion: scope.dataVersion,
      cacheEpoch: "local-20260819-4",
      maxTransferBytes: 33554432,
      scopeVersions: { [scope.scopeKey]: scope.dataVersion, [argentina.scopeKey]: argentina.dataVersion, [argentinaSource.scopeKey]: argentinaSource.dataVersion },
      materializedOnly: true,
      issueFiltersEnabled: false
    },
    user: { email: "admin.local@bbva.com", role: "admin", displayName: "Admin local" },
    scopes: [scope, argentina, argentinaSource],
    countries: ["España", "Argentina"],
    contactCenterEnabledCountries: ["Argentina"],
    sources: [{ source_id: "jira:espana:core", source_type: "materialized", alias: "Core", country: "España" }],
    administration: {
      reportDriveFolder: { id: "local-folder", name: "Informes locales", url: "https://drive.google.com/" },
      importReady: true
    },
    initialState: {
      panel: "overview",
      scopeKey: scope.scopeKey,
      trendChart: "timeseries",
      insightsId: "evolution",
      issuesView: "Cards",
      page: 1,
      pageSize: 50
    },
    dashboard: { ...common, ...overview }
  };
  const mocks = {
    getBootstrap: () => bootstrap,
    queryDashboard: (request) => ({ ...dashboard(request), scopeKey: request.scopeKey, contactCenter: request.contactCenter || "" }),
    recordAnalyticsEvents: (events) => ({ accepted: Array.isArray(events) ? events.length : 0 }),
    getIssueDetail: () => issue,
    getPeriodReportStatus: (scopeKey, contactCenter = "") => ({
      scopeKey,
      job: {
        contactCenter,
        reportId: `${scopeKey}::${contactCenter || "all"}`,
        fileUrl: `https://docs.google.com/presentation/d/local-${contactCenter || "all"}/edit`,
        slideCount: 9,
        rowCount: 13,
        newsletterTested: true,
        newsletterSent: false,
        newsletterSenderReady: true,
        newsletterSender: "bug-resolution-radar.group@bbva.com",
        newsletterSenderMode: "Gmail API · remitente corporativo verificado",
        recipientCount: 2
      },
      folder: bootstrap.administration.reportDriveFolder
    }),
    sendPeriodNewsletter: (_reportId, mode) => ({
      recipientCount: mode === "test" ? 1 : 2,
      testRecipient: "admin.local@bbva.com"
    }),
    listImportRuns: () => [{
      started_at: "2026-07-28T10:00:00Z",
      file_name: "traslado-local.brr",
      status: "completed"
    }],
    getAdminConsole: () => ({
      health: {
        status: "Operativa (simulada)",
        appVersion: "2026.08.19.6",
        contractVersion: "5.1.0",
        accessPolicy: "Dominio @bbva.com",
        lastImportAt: scope.activatedAt,
        publishedScopes: 3,
        publishedReports: 5,
        newsletterRecipientsSent: 2,
        analyticsUsers: 3,
        analyticsEvents: 48,
        projectionBytes: 24576,
        dataVersion: scope.dataVersion,
        reportSlides: 9,
        generatedAt: scope.activatedAt,
        applicationUrl: "http://127.0.0.1/",
        slidesUrl: "https://docs.google.com/presentation/"
      },
      reportDriveFolder: bootstrap.administration.reportDriveFolder,
      summaryCharts: {
        selected: ["timeseries", "open_priority_pie", "resolution_hist"],
        defaults: ["timeseries", "open_priority_pie", "resolution_hist"]
      }
    }),
    saveReportDriveFolder: () => bootstrap.administration.reportDriveFolder,
    getNewsletterSettings: () => ({
      sender: {
        requested: "bug-resolution-radar.group@bbva.com",
        effective: "bug-resolution-radar.group@bbva.com",
        ready: true,
        verificationStatus: "accepted",
        mode: "Gmail API · remitente corporativo verificado"
      },
      reports: [{
        reportId: `${scope.scopeKey}::all`,
        scopeKey: scope.scopeKey, baseScopeKey: scope.scopeKey, contactCenter: "",
        label: scope.scopeLabel,
        createdAt: scope.activatedAt
      }, ...[...bootstrap.scopes.filter(item => item.country === "Argentina")].flatMap(selected => ["PYME", "BEI"].map(contactCenter => ({
        reportId: `${selected.scopeKey}::${contactCenter}`,
        scopeKey: `${selected.scopeKey}::contact-center:${contactCenter}`,
        baseScopeKey: selected.scopeKey, contactCenter,
        label: `${selected.scopeLabel} · ${contactCenter}`, createdAt: selected.activatedAt
      })))],
      recipients: [],
      audit: []
    }),
    saveNewsletterRecipient: ({ reportId, email, active }) => ({
      recipientUid: `${reportId}::${email}`,
      reportId,
      snapshotId: scope.snapshotId,
      scopeKey: scope.scopeKey,
      scopeLabel: scope.scopeLabel,
      email,
      active,
      updatedAt: new Date().toISOString()
    }),
    getUsageAnalytics: () => ({
      generatedAt: "2026-07-28T12:01:00Z",
      kpis: { usersToday: 1, usersMonth: 1, usersYear: 1, sessionsToday: 1, sessionsMonth: 1, sessionsYear: 1, eventsToday: 1, errorsMonth: 0 },
      weekOverWeek: { users: 1, previousUsers: 0, sessions: 1, previousSessions: 0, usersChangePct: null, sessionsChangePct: null },
      adoptionUsers: [{ email: "admin.local@bbva.com", firstSeenAt: "2026-07-28T11:00:00Z", lastSeenAt: "2026-07-28T11:00:00Z", recentSessions: 1, recentEvents: 1, sessions: 1, events: 1 }],
      dailyTrend: [{ date: "2026-07-28", users: 1, sessions: 1, events: 1, errors: 0 }],
      topViews: [{ key: "overview", count: 1 }], topActions: [], devices: [{ key: "DESKTOP", count: 1 }],
      mostActive: [], leastActive: [], tracking: { coverageStart: "2026-07-28T11:00:00Z", rowsAnalyzed: 1 }
    }),
    getAnalyticsReport: ({ userEmail = "", days = 30, captureMode = "preview" } = {}) => ({
      schemaVersion: "2.2",
      export: {
        captureMode,
        generatedAt: "2026-07-28T12:01:00Z",
        appVersion: "local",
        contractVersion: "5.1.0",
        queryStartAt: "2026-06-28T12:01:00Z",
        queryEndAt: "2026-07-28T12:01:00Z",
        dataAsOf: scope.activatedAt,
        sourceRowsAvailable: 1,
        matchingRows: 1,
        includedRows: 1,
        detailLimit: captureMode === "export" ? 2000 : 100,
        sourceRetentionLimit: 50000
      },
      filters: { userEmail, days },
      summary: {
        events: 1,
        users: 1,
        sessions: 1,
        errors: 0,
        currentWeekEvents: 1,
        previousWeekEvents: 0,
        weekOverWeekPct: 100,
        averageDurationMs: 112,
        p95DurationMs: 240
      },
      users: ["admin.local@bbva.com"],
      events: [{ label: "navigation", count: 1 }],
      panels: [{ label: "overview", count: 1 }],
      timeline: [{ day: "2026-07-28", count: 1 }],
      rows: [{
        eventAt: scope.activatedAt,
        userEmail: "admin.local@bbva.com",
        eventName: "navigation",
        durationMs: 84
      }],
      quality: {
        summaryCompleteForWindow: true,
        rowsTruncated: false,
        invalidTimestampRows: 0,
        futureTimestampRowsExcluded: 0,
        sourceAtRetentionLimit: false,
        unversionedEvents: 0
      },
      versions: [{ appVersion: "local", count: 1 }],
      semantics: {},
      integrity: { algorithm: "SHA-256", sha256: "local" }
    }),
    saveSummaryChartIds: (chartIds) => ({
      chartIds,
      selected: chartIds,
      defaults: ["timeseries", "open_priority_pie", "resolution_hist"]
    })
  };
  return `<script>
  window.Plotly = {
    react(node) {
      node.innerHTML = '<div style="display:grid;place-items:center;height:100%;color:var(--color-primary-text-secondary)">Gráfico Plotly simulado localmente</div>';
    },
    purge() {}
  };
  (() => {
    const scope = ${JSON.stringify(scope)};
    const chartCatalog = ${JSON.stringify(chartCatalog)};
    const figure = ${JSON.stringify(figure)};
    const issue = ${JSON.stringify(issue)};
    const overview = ${JSON.stringify(overview)};
    const common = ${JSON.stringify(common)};
    const bootstrap = ${JSON.stringify(bootstrap)};
    const executableMocks = {};
    const mocks = executableMocks;
    const dashboard = ${dashboard.toString()};
    ${Object.entries(mocks).map(([name, handler]) =>
      `executableMocks[${JSON.stringify(name)}] = ${handler.toString()};`
    ).join("\n")}
    const runner = (success, failure) => new Proxy({}, {
      get(_target, property) {
        if (property === 'withSuccessHandler') return handler => runner(handler, failure);
        if (property === 'withFailureHandler') return handler => runner(success, handler);
        return (...args) => window.setTimeout(() => {
          try {
            const handler = executableMocks[property];
            if (!handler) throw new Error('RPC local no implementado: ' + String(property));
            success({ ok: true, data: handler(...args) });
          } catch (error) {
            if (failure) failure(error);
          }
        }, 35);
      }
    });
    window.google = { script: { run: runner(null, null) } };
  })();
  </script>`;
}

export function renderWebapp() {
  let html = source("Index.html");
  html = html.replace(/<\?!=\s*_clientBootstrapMarkup_\([^)]*\)\s*\?>/, bootstrapMarkup());
  html = html.replace(/<\?!=\s*_include_\('([^']+)'\);\s*\?>/g, (_match, name) => source(`${name}.html`));
  html = html.replace("</head>", `${localRuntimeMarkup()}</head>`);
  if (/<\?[!=]?/.test(html)) {
    throw new Error("La composición local conserva directivas de plantilla sin resolver.");
  }
  return html;
}

export function validateRenderedWebapp(html = renderWebapp()) {
  if (!html.includes("window.__RADAR_LOCAL__=true")) {
    throw new Error("Falta el bootstrap de WebApp local.");
  }
  if (!html.includes("window.google = { script: { run:")) {
    throw new Error("Falta el mock local de google.script.run.");
  }
  for (const [index, match] of [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].entries()) {
    new vm.Script(match[1], { filename: `webapp-local:inline-${index + 1}` });
  }
  return true;
}

function openBrowser(url) {
  const commands = {
    darwin: ["open", [url]],
    win32: ["cmd", ["/c", "start", "", url]]
  };
  const [command, args] = commands[process.platform] || ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

function argumentValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function main() {
  const html = renderWebapp();
  validateRenderedWebapp(html);
  if (process.argv.includes("--check")) {
    console.log("WebApp local compuesta y validada correctamente.");
    return;
  }
  const host = argumentValue("--host", "127.0.0.1");
  const port = Number(argumentValue("--port", "4174"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("El puerto local no es válido.");
  }
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.url === "/healthz") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ ok: true, contract: "v3" }));
      return;
    }
    if (request.url !== "/" && request.url !== "/index.html") {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  });
  server.listen(port, host, () => {
    const url = `http://${host}:${port}/`;
    console.log(`WebApp GPC local disponible en ${url}`);
    console.log("Los servicios Google están simulados; Ctrl+C detiene el servidor.");
    if (!process.argv.includes("--no-open")) openBrowser(url);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
