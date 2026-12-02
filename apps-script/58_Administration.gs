/** Administrator console, Drive navigation and lightweight first-party analytics. */
const SUMMARY_CHART_DEFAULTS = Object.freeze([
  'timeseries',
  'open_priority_pie',
  'resolution_hist'
]);

/** Registra automáticamente la versión servida la primera vez que la abre un admin. */
function _registerAppVersion_(email) {
  const config = _getConfigMap_();
  if (_text_(config.APP_VERSION) === RADAR.appVersion) return;
  _setConfig_(
    'APP_VERSION',
    RADAR.appVersion,
    'string',
    'Versión de código de la WebApp desplegada',
    _canonicalEmail_(email) || RADAR.initialAdmin
  );
}

function registerAppVersion() {
  return _rpc_(function () {
    const user = _requireAdmin_();
    _registerAppVersion_(user.email);
    return { version: RADAR.appVersion };
  });
}

function _configuredSummaryChartIds_() {
  const allowed = new Set([
    'timeseries',
    'age_buckets',
    'open_status_bar',
    'open_priority_pie',
    'resolution_hist'
  ]);
  const configured = _getConfigMap_().SUMMARY_CHART_IDS;
  const values = Array.isArray(configured) ? configured : [];
  const selected = [];
  values.forEach(function (value) {
    const id = _text_(value);
    if (allowed.has(id) && selected.indexOf(id) < 0) selected.push(id);
  });
  SUMMARY_CHART_DEFAULTS.forEach(function (id) {
    if (selected.indexOf(id) < 0) selected.push(id);
  });
  return selected.slice(0, 3);
}

function saveSummaryChartIds(chartIds) {
  return _rpc_(function () {
    const user = _requireAdmin_();
    const values = Array.isArray(chartIds) ? chartIds : [];
    _assert_(values.length === 3, 'Selecciona exactamente tres gráficos.', 'VALIDATION_ERROR');
    const selected = [];
    values.forEach(function (value) {
      const id = _text_(value);
      _assert_([
        'timeseries', 'age_buckets', 'open_status_bar',
        'open_priority_pie', 'resolution_hist'
      ].indexOf(id) >= 0, 'Se ha seleccionado un gráfico no disponible.', 'VALIDATION_ERROR');
      _assert_(selected.indexOf(id) < 0, 'No se pueden repetir gráficos.', 'VALIDATION_ERROR');
      selected.push(id);
    });
    _setConfig_('SUMMARY_CHART_IDS', selected, 'json', 'Tres gráficos visibles en Resumen', user.email);
    _invalidateCaches_();
    return { chartIds: selected, defaults: SUMMARY_CHART_DEFAULTS.slice() };
  });
}

function _latestImportRun_() {
  return _readRecords_(RADAR.sheets.importRuns).filter(function (row) {
    return _text_(row.status) === 'completed';
  }).sort(function (left, right) {
    return (_date_(right.finished_at) || new Date(0)).getTime() -
      (_date_(left.finished_at) || new Date(0)).getTime();
  })[0] || null;
}

function getAdminConsole() {
  return _rpc_(function () {
    _requireAdmin_();
    const manifest = _workspaceManifest_();
    const scopes = manifest.scopes;
    const latestImport = _latestImportRun_();
    const reports = _newsletterReports_();
    const audit = _readRecords_(RADAR.sheets.newsletterAudit);
    const analytics = _readRecords_(RADAR.sheets.analyticsEvents);
    return {
      health: {
        status: scopes.length ? 'Operativa' : 'Sin snapshot',
        appVersion: RADAR.appVersion,
        contractVersion: RADAR.contractVersion,
        lastImportAt: latestImport ? latestImport.finished_at : null,
        publishedScopes: scopes.length,
        publishedReports: reports.length,
        newsletterRecipientsSent: audit.filter(row => _text_(row.mode) === 'send' && _text_(row.status) === 'sent')
          .reduce((count, row) => count + Number(row.recipient_count || 0), 0),
        analyticsUsers: new Set(analytics.map(row => _canonicalEmail_(row.user_email)).filter(Boolean)).size,
        analyticsEvents: analytics.length,
        applicationUrl: _sanitizeUrl_(ScriptApp.getService().getUrl() || ''),
        accessPolicy: 'Dominio @' + RADAR.allowedDomain,
        generatedAt: _nowIso_()
      },
      reportDriveFolder: _reportDriveFolderSetting_(),
      summaryCharts: { selected: _configuredSummaryChartIds_(), defaults: SUMMARY_CHART_DEFAULTS.slice() }
    };
  });
}

function recordAnalyticsEvents(events) {
  return _rpc_(function () {
    const user = _domainViewer_();
    const batch = Array.isArray(events) ? events.slice(0, 20) : [];
    if (!batch.length) return { accepted: 0 };
    const rows = batch.map(function (event) {
      const input = event || {};
      return {
        event_id: _uuid_(),
        event_at: _date_(input.eventAt) || _nowIso_(),
        user_email: user.email,
        session_id: _sanitizeText_(input.sessionId, 100),
        event_name: _sanitizeText_(input.eventName, 100),
        route: _sanitizeText_(input.route, 100),
        panel: _sanitizeText_(input.panel, 100),
        scope_key: _sanitizeText_(input.scopeKey, 300),
        duration_ms: Math.max(0, Math.min(600000, Number(input.durationMs || 0))),
        status: _sanitizeText_(input.status, 40),
        details_json: _safeJsonStringify_(_webSafe_(input.details || {})),
        user_agent: _sanitizeText_(input.userAgent, 500)
      };
    }).filter(function (row) {
      return Boolean(row.event_name && row.session_id);
    });
    if (!rows.length) return { accepted: 0 };
    _withApplicationLock_(function () {
      _appendRecords_(RADAR.sheets.analyticsEvents, rows);
      const sheet = _sheet_(RADAR.sheets.analyticsEvents);
      const excess = Math.max(0, sheet.getLastRow() - 50001);
      if (excess) {
        sheet.deleteRows(2, excess);
        _forgetSheet_(RADAR.sheets.analyticsEvents);
      }
    });
    return { accepted: rows.length };
  });
}

function _analyticsPercentile_(values, percentile) {
  if (!values.length) return 0;
  const sorted = values.slice().sort(function (left, right) { return left - right; });
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * percentile))];
}

function _analyticsCanonicalJson_(value) {
  const normalize = function (item) {
    if (item instanceof Date || Object.prototype.toString.call(item) === '[object Date]') {
      return item.toISOString();
    }
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') {
      const out = {};
      Object.keys(item).sort().forEach(function (key) {
        out[key] = normalize(item[key]);
      });
      return out;
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function getAnalyticsReport(request) {
  return _rpc_(function () {
    _requireAdmin_();
    const input = request || {};
    _assertExactFields_(input, ['userEmail', 'days', 'captureMode'], 'analyticsReport');
    const days = Math.max(1, Math.min(365, Math.floor(Number(input.days || 30))));
    const userEmail = _canonicalEmail_(input.userEmail);
    const captureMode = _text_(input.captureMode) === 'export' ? 'export' : 'preview';
    const allRows = _readRecords_(RADAR.sheets.analyticsEvents);
    const now = Date.now();
    const generatedAt = new Date(now).toISOString();
    const dayMs = 24 * 60 * 60 * 1000;
    const cutoff = now - days * dayMs;
    const selectedUserRows = allRows.filter(function (row) {
      return !userEmail || _canonicalEmail_(row.user_email) === userEmail;
    });
    let invalidTimestampRows = 0;
    let futureTimestampRows = 0;
    selectedUserRows.forEach(function (row) {
      const stamp = _date_(row.event_at);
      if (!stamp) invalidTimestampRows += 1;
      else if (stamp.getTime() > now) futureTimestampRows += 1;
    });
    const rows = selectedUserRows.filter(function (row) {
      const stamp = _date_(row.event_at);
      return stamp && stamp.getTime() >= cutoff && stamp.getTime() <= now;
    }).sort(function (left, right) {
      return _date_(left.event_at).getTime() - _date_(right.event_at).getTime();
    });
    const currentWeekStart = now - 7 * dayMs;
    const previousWeekStart = now - 14 * dayMs;
    const currentWeekEvents = selectedUserRows.filter(function (row) {
      const stamp = _date_(row.event_at);
      return stamp && stamp.getTime() >= currentWeekStart && stamp.getTime() <= now;
    }).length;
    const previousWeekEvents = selectedUserRows.filter(function (row) {
      const stamp = _date_(row.event_at);
      return stamp && stamp.getTime() >= previousWeekStart &&
        stamp.getTime() < currentWeekStart;
    }).length;
    const weekOverWeekPct = previousWeekEvents
      ? Math.round((currentWeekEvents - previousWeekEvents) / previousWeekEvents * 1000) / 10
      : (currentWeekEvents ? 100 : 0);
    const byEvent = {};
    const byPanel = {};
    const byDay = {};
    const byVersion = {};
    const users = new Set();
    const sessions = new Set();
    const durations = [];
    let errors = 0;
    let unversionedEvents = 0;
    rows.forEach(function (row) {
      const eventName = _text_(row.event_name);
      const details = _safeJsonParse_(row.details_json, {});
      const appVersion = _text_(details && details._telemetry && details._telemetry.appVersion);
      const versionLabel = appVersion || 'legacy-unknown';
      const panel = _text_(row.panel || row.route) || 'sin-sección';
      const day = _dayKey_(row.event_at);
      byEvent[eventName] = Number(byEvent[eventName] || 0) + 1;
      byPanel[panel] = Number(byPanel[panel] || 0) + 1;
      byDay[day] = Number(byDay[day] || 0) + 1;
      byVersion[versionLabel] = Number(byVersion[versionLabel] || 0) + 1;
      if (!appVersion) unversionedEvents += 1;
      users.add(_canonicalEmail_(row.user_email));
      sessions.add(_text_(row.session_id));
      const duration = Number(row.duration_ms || 0);
      if (duration > 0) durations.push(duration);
      if (_text_(row.status) === 'error' || eventName === 'client_error') errors += 1;
    });
    const descendingEntries = function (record) {
      return Object.keys(record).map(function (key) {
        return { label: key, count: Number(record[key] || 0) };
      }).sort(function (left, right) {
        return right.count - left.count || left.label.localeCompare(right.label);
      });
    };
    const detailLimit = captureMode === 'export' ? 2000 : 100;
    const detailRows = rows.slice(-detailLimit).reverse().map(function (row) {
      const details = _safeJsonParse_(row.details_json, {});
      return {
        eventAt: row.event_at,
        userEmail: _canonicalEmail_(row.user_email),
        sessionId: _text_(row.session_id),
        eventName: _text_(row.event_name),
        route: _text_(row.route),
        panel: _text_(row.panel),
        scopeKey: _text_(row.scope_key),
        durationMs: Number(row.duration_ms || 0),
        status: _text_(row.status),
        appVersion: _text_(details && details._telemetry && details._telemetry.appVersion) || 'legacy-unknown',
        details: details
      };
    });
    const report = {
      schemaVersion: '2.2',
      export: {
        captureMode: captureMode,
        generatedAt: generatedAt,
        appVersion: RADAR.appVersion,
        contractVersion: RADAR.contractVersion,
        queryStartAt: new Date(cutoff).toISOString(),
        queryEndAt: generatedAt,
        dataAsOf: rows.length ? _date_(rows[rows.length - 1].event_at).toISOString() : null,
        sourceRowsAvailable: allRows.length,
        matchingRows: rows.length,
        includedRows: detailRows.length,
        detailLimit: detailLimit,
        sourceRetentionLimit: 50000
      },
      filters: { userEmail: userEmail, days: days },
      summary: {
        events: rows.length,
        users: users.size,
        sessions: sessions.size,
        errors: errors,
        currentWeekEvents: currentWeekEvents,
        previousWeekEvents: previousWeekEvents,
        weekOverWeekPct: weekOverWeekPct,
        averageDurationMs: durations.length
          ? Math.round(durations.reduce(function (sum, value) { return sum + value; }, 0) / durations.length)
          : 0,
        p95DurationMs: Math.round(_analyticsPercentile_(durations, 0.95))
      },
      users: Array.from(users).filter(Boolean).sort(),
      events: descendingEntries(byEvent),
      panels: descendingEntries(byPanel),
      versions: descendingEntries(byVersion).map(function (item) {
        return { appVersion: item.label, count: item.count };
      }),
      timeline: Object.keys(byDay).sort().map(function (day) {
        return { day: day, count: byDay[day] };
      }),
      rows: detailRows,
      quality: {
        summaryCompleteForWindow: allRows.length < 50000,
        rowsTruncated: rows.length > detailLimit,
        invalidTimestampRows: invalidTimestampRows,
        futureTimestampRowsExcluded: futureTimestampRows,
        sourceAtRetentionLimit: allRows.length >= 50000,
        unversionedEvents: unversionedEvents
      },
      semantics: {
        summary: 'Calculado con todos los eventos conservados que coinciden con filtros y ventana, aunque rows esté truncado. Consulta quality.summaryCompleteForWindow.',
        rows: 'Detalle de los eventos más recientes, limitado por export.detailLimit y ordenado de más reciente a más antiguo.',
        duration: 'averageDurationMs y p95DurationMs excluyen duraciones iguales a cero.',
        errors: 'status=error o eventName=client_error.',
        weekOverWeek: 'Últimos 7 días móviles frente a los 7 días móviles inmediatamente anteriores; no son semanas naturales.',
        freshness: 'generatedAt identifica la captura del servidor; dataAsOf identifica el evento incluido más reciente.',
        versionAttribution: 'Usa versions y rows[].appVersion para atribuir rendimiento. legacy-unknown puede mezclar código ya eliminado y no debe justificar cambios en la versión actual.',
        exportProtocol: captureMode === 'export'
          ? 'La WebApp vació y confirmó su cola local antes de solicitar esta captura al servidor. La propia RPC de captura y el evento posterior de descarga quedan fuera por definición.'
          : 'Vista previa del servidor; utiliza una descarga con captureMode=export para análisis externo.'
      }
    };
    report.integrity = {
      algorithm: 'SHA-256',
      canonicalization: 'JSON con claves de objeto ordenadas alfabéticamente, sin integrity',
      sha256: _hash_(_analyticsCanonicalJson_(report))
    };
    return report;
  });
}

/** Market Pulse adoption/usage projection over BRR's existing AnalyticsEvents sheet. */
function getUsageAnalytics() {
  return _rpc_(function () {
    _requireAdmin_();
    const source = _readRecords_(RADAR.sheets.analyticsEvents);
    const now = new Date();
    const rows = [];
    let excludedAnonymous = 0;
    let excludedInvalid = 0;
    source.forEach(function (row) {
      const stamp = _date_(row.event_at);
      if (!stamp || stamp > now || !_text_(row.session_id)) { excludedInvalid += 1; return; }
      if (!_canonicalEmail_(row.user_email)) { excludedAnonymous += 1; return; }
      const details = _safeJsonParse_(row.details_json, {}) || {};
      const name = _text_(row.event_name);
      const view = _text_(row.route) === 'dashboard' ? _text_(row.panel) : _text_(row.route);
      const type = _text_(row.status) === 'error' || name === 'client_error' ? 'ERROR' :
        ['app_open', 'navigation', 'admin_navigation'].includes(name) ? 'VIEW' :
        /filter|selected|selection/i.test(name) ? 'FILTER' :
        /rpc|performance|timing/i.test(name) || Number(row.duration_ms) > 0 ? 'PERFORMANCE' : 'ACTION';
      const measuredDevice = _text_(details._telemetry && details._telemetry.device);
      const ua = _text_(row.user_agent);
      const device = ['DESKTOP','MOBILE','TABLET'].includes(measuredDevice) ? measuredDevice :
        /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? 'TABLET' :
        /Mobile|iPhone|iPod/i.test(ua) ? 'MOBILE' : 'UNKNOWN';
      rows.push([stamp, _canonicalEmail_(row.user_email), _text_(row.session_id), type, view,
        name, _sanitizeText_(details.message || '', 240), device]);
    });
    rows.sort((a, b) => a[0].getTime() - b[0].getTime());
    return _buildRadarUsageAnalytics_(rows, 'UTC', now, {
      totalRows: source.length, rowsAnalyzed: rows.length, truncated: source.length >= 50000,
      excludedAnonymous: excludedAnonymous, excludedInvalid: excludedInvalid
    });
  });
}

function _buildRadarUsageAnalytics_(rows, timeZone, now, tracking) {
  const indexes = {timestamp:0,user_email:1,session_id:2,event_type:3,view:4,action:5,detail:6,device:7};
  const today = _radarUsageDateKey_(now, timeZone);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const currentWeek = _radarUsageWeekKey_(today);
  const previousWeek = _radarUsageOffsetDateKey_(currentWeek, -7);
  const previousComparableEnd = _radarUsageOffsetDateKey_(today, -7);
  const daily = {};
  const users = {};
  const views = {};
  const actions = {};
  const devices = {};
  const unique = { day: {}, month: {}, year: {}, week: {}, previousWeek: {} };
  const sessions = { day: {}, month: {}, year: {}, week: {}, previousWeek: {} };
  let eventsToday = 0;
  let errorsMonth = 0;

  const adoption = new Map();
  const adoptionStart = now.getTime() - 30 * 86400000;
  (rows || []).forEach(function (row) {
    const timestamp = row[indexes.timestamp];
    if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime()) || timestamp > now) return;
    const dateKey = _radarUsageDateKey_(timestamp, timeZone);
    const email = _canonicalEmail_(row[indexes.user_email]);
    if (!email) return;
    const rawSession = _text_(row[indexes.session_id]);
    if (!rawSession) return;
    const sessionId = email + '|' + rawSession;
    if (dateKey >= currentWeek && dateKey <= today) {
      unique.week[email] = true; sessions.week[sessionId] = true;
    } else if (dateKey >= previousWeek && dateKey <= previousComparableEnd) {
      unique.previousWeek[email] = true; sessions.previousWeek[sessionId] = true;
    }
    if (!adoption.has(email)) adoption.set(email, { email, sessions: new Set(), events: 0, first: timestamp, last: timestamp,
      recentSessions: new Set(), recentEvents: 0 });
    const active = adoption.get(email);
    active.sessions.add(rawSession);
    active.events++;
    if (timestamp < active.first) active.first = timestamp;
    if (timestamp > active.last) active.last = timestamp;
    if (timestamp.getTime() >= adoptionStart) {
      active.recentSessions.add(rawSession);
      active.recentEvents++;
    }
    const day = daily[dateKey] || (daily[dateKey] = { users: {}, sessions: {}, events: 0, errors: 0 });
    day.users[email] = true; day.sessions[sessionId] = true; day.events += 1;
    if (dateKey.slice(0, 4) !== year) return;
    const type = _text_(row[indexes.event_type]);
    const view = _text_(row[indexes.view]).toLowerCase();
    const action = _text_(row[indexes.action]);
    const device = _text_(row[indexes.device]) || 'UNKNOWN';
    const item = users[email] || (users[email] = {
      email: email, sessions: {}, activeDays: {}, views: 0, actions: 0, errors: 0, events: 0,
      firstSeenAt: timestamp, lastSeenAt: timestamp
    });
    item.events++;
    item.sessions[sessionId] = true;
    item.activeDays[dateKey] = true;
    item.firstSeenAt = timestamp < item.firstSeenAt ? timestamp : item.firstSeenAt;
    item.lastSeenAt = timestamp > item.lastSeenAt ? timestamp : item.lastSeenAt;
    unique.year[email] = true;
    sessions.year[sessionId] = true;
    if (dateKey === today) {
      unique.day[email] = true; sessions.day[sessionId] = true; eventsToday += 1;
    }
    if (dateKey.slice(0, 7) === month) {
      unique.month[email] = true; sessions.month[sessionId] = true;
    }
    if (type === 'VIEW' && view) {
      item.views += 1;
      views[view] = (views[view] || 0) + 1;
    } else if (type === 'ACTION' || type === 'FILTER') {
      item.actions += 1;
      if (action) actions[action] = (actions[action] || 0) + 1;
    } else if (type === 'ERROR') {
      item.errors += 1; day.errors += 1;
      if (dateKey.slice(0, 7) === month) errorsMonth += 1;
    }
    devices[device] = (devices[device] || 0) + 1;
  });

  const ranking = Object.keys(users).map(function (email) {
    const item = users[email];
    return {
      email: email, sessions: Object.keys(item.sessions).length,
      activeDays: Object.keys(item.activeDays).length, views: item.views,
      actions: item.actions, errors: item.errors, events: item.events,
      firstSeenAt: item.firstSeenAt.toISOString(), lastSeenAt: item.lastSeenAt.toISOString()
    };
  }).sort(function (a, b) {
    return b.activeDays - a.activeDays || b.sessions - a.sessions || b.views - a.views ||
      a.email.localeCompare(b.email);
  });
  const leastActive = ranking.slice().sort(function (a, b) {
    return a.activeDays - b.activeDays || a.sessions - b.sessions || a.views - b.views ||
      a.lastSeenAt.localeCompare(b.lastSeenAt);
  });
  const dailyTrend = [];
  for (let offset = -29; offset <= 0; offset += 1) {
    const key = _radarUsageOffsetDateKey_(today, offset);
    const item = daily[key] || { users: {}, sessions: {}, events: 0, errors: 0 };
    dailyTrend.push({
      date: key, users: Object.keys(item.users).length, sessions: Object.keys(item.sessions).length,
      events: item.events, errors: item.errors
    });
  }
  const currentWeekUsers = Object.keys(unique.week).length;
  const previousWeekUsers = Object.keys(unique.previousWeek).length;
  const currentWeekSessions = Object.keys(sessions.week).length;
  const previousWeekSessions = Object.keys(sessions.previousWeek).length;
  return {
    generatedAt: now.toISOString(),
    kpis: {
      usersToday: Object.keys(unique.day).length,
      usersMonth: Object.keys(unique.month).length,
      usersYear: Object.keys(unique.year).length,
      sessionsToday: Object.keys(sessions.day).length,
      sessionsMonth: Object.keys(sessions.month).length,
      sessionsYear: Object.keys(sessions.year).length,
      eventsToday: eventsToday,
      errorsMonth: errorsMonth
    },
    weekOverWeek: {
      users: currentWeekUsers, previousUsers: previousWeekUsers,
      usersChangePct: _radarUsageChangePct_(currentWeekUsers, previousWeekUsers),
      sessions: currentWeekSessions, previousSessions: previousWeekSessions,
      sessionsChangePct: _radarUsageChangePct_(currentWeekSessions, previousWeekSessions)
    },
    dailyTrend: dailyTrend.slice(-14),
    adoptionTrend: dailyTrend,
    topViews: _radarUsageCountRanking_(views),
    topActions: _radarUsageCountRanking_(actions),
    devices: _radarUsageCountRanking_(devices),
    adoptionUsers: [...adoption.values()].map(row => ({
      email: row.email, sessions: row.sessions.size, events: row.events,
      recentSessions: row.recentSessions.size, recentEvents: row.recentEvents,
      firstSeenAt: row.first.toISOString(), lastSeenAt: row.last.toISOString()
    })).sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.email.localeCompare(b.email)),
    mostActive: ranking.slice(0, 10),
    leastActive: leastActive.slice(0, 10),
    tracking: Object.assign({}, tracking || {}, {
      coverageStart: rows && rows.length && rows[0][indexes.timestamp] instanceof Date ?
        rows[0][indexes.timestamp].toISOString() : ''
    })
  };
}

function _radarUsageCountRanking_(counts) {
  return Object.keys(counts || {}).map(function (key) {
    return { key: key, count: counts[key] };
  }).sort(function (a, b) { return b.count - a.count || a.key.localeCompare(b.key); });
}

function _radarUsageChangePct_(current, previous) {
  if (!previous) return current ? null : 0;
  return Math.round((current - previous) / previous * 1000) / 10;
}

function _radarUsageDateKey_(value, timeZone) {
  return Utilities.formatDate(value, timeZone, 'yyyy-MM-dd');
}

function _radarUsageOffsetDateKey_(dateKey, offset) {
  const date = new Date(dateKey + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function _radarUsageWeekKey_(dateKey) {
  const date = new Date(dateKey + 'T00:00:00Z');
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
}
