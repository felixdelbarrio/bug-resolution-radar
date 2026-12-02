from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APPS_SCRIPT = ROOT / "apps-script"


def _source(name: str) -> str:
    return (APPS_SCRIPT / name).read_text(encoding="utf-8")


def _function_body(source: str, function_name: str) -> str:
    match = re.search(
        rf"\bfunction\s+{re.escape(function_name)}\s*\([^)]*\)\s*\{{",
        source,
    )
    assert match is not None, f"No existe la función {function_name}"
    start = match.end()
    depth = 1
    index = start
    quote = ""
    escaped = False
    while index < len(source):
        char = source[index]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = ""
        elif char in {"'", '"', "`"}:
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return source[start:index]
        index += 1
    raise AssertionError(f"La función {function_name} no cierra correctamente")


def test_apps_script_sources_are_valid_javascript() -> None:
    sources = "\n".join(
        path.read_text(encoding="utf-8") for path in sorted(APPS_SCRIPT.glob("*.gs"))
    )
    result = subprocess.run(
        ["node", "--check", "-"],
        input=sources,
        text=True,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_apps_script_has_no_duplicate_global_functions() -> None:
    declarations: dict[str, list[str]] = {}
    for path in sorted(APPS_SCRIPT.glob("*.gs")):
        for function_name in re.findall(
            r"(?m)^function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(",
            path.read_text(encoding="utf-8"),
        ):
            declarations.setdefault(function_name, []).append(path.name)
    duplicates = {
        function_name: files for function_name, files in declarations.items() if len(files) > 1
    }
    assert duplicates == {}


def test_apps_script_design_tokens_are_centralized_and_complete() -> None:
    design = _source("DesignSystem.html")
    index = _source("Index.html")
    bootstrap = _function_body(_source("60_WebApp.gs"), "_clientBootstrapMarkup_")
    newsletter = _function_body(_source("56_Newsletter.gs"), "_newsletterRender_")
    for required in (
        "--color-primary-bg-action",
        "--font-body",
        "--radius-container",
        "--signal-status-progress",
        "--chart-series-1",
    ):
        assert required in design
    assert "_clientBootstrapMarkup_(sharedToken || '')" in index
    for module in ("DesignSystem", "MarketAssets", "RadarFilters", "Views", "Responsive"):
        assert f"_include_('{module}')" in index
    assert "window.__RADAR_SHARE_TOKEN__" in bootstrap
    assert "DESIGN_TOKENS.web" not in bootstrap
    assert "--bbva-" not in design + _source("Views.html")
    assert "radar-design-tokens" not in bootstrap
    assert "<?" not in design and "?>" not in design
    assert "DESIGN_TOKENS.radius" in newsletter
    assert "DESIGN_TOKENS.effect.emailShadow" in newsletter
    result = subprocess.run(
        ["node", "scripts/sync_market_design.mjs", "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_runtime_repairs_retired_report_share_expiry_column_before_use() -> None:
    sheets = _source("40_Sheets.gs")
    validate = _function_body(sheets, "_validateSheetContract_")
    repair = _function_body(sheets, "_tryRepairCompatibleSheetContract_")

    assert "REPORT_SHARES: Object.freeze(['expires_at'])" in sheets
    assert "_tryRepairCompatibleSheetContract_(sheetName, sheet, actual, expected)" in validate
    assert "expected.every(function (header) { return seen.has(header); })" in repair
    assert "expected.indexOf(header) >= 0 || retired.has(header)" in repair
    assert "expected.map(function (header)" in repair
    assert "sourceIndex[header]" in repair
    assert "clearContent();" in repair
    assert "_forgetSheet_(sheetName)" in repair


def test_setup_remaps_compatible_sheet_contract_changes_by_header_name() -> None:
    setup = _source("90_Setup.gs")
    migration = _function_body(setup, "_migrateSheetHeaders_")
    setup_application = _function_body(setup, "setupApplication")

    assert "seen.has(header)" in migration
    assert "expected.indexOf(header) < 0" not in migration
    assert "sourceIndex[header] = index" in migration
    assert "formulas[rowIndex][columnIndex] || row[columnIndex]" in migration
    assert "expected.map(function (header)" in migration
    assert "_migrateSheetHeaders_(name, sheet)" in setup_application
    assert "_validateSheetContract_(name)" in setup_application


def test_setup_removes_only_known_legacy_storage_after_contract_creation() -> None:
    setup = _source("90_Setup.gs")
    reset_collisions = _function_body(setup, "_resetLegacyContractCollisions_")
    remove_obsolete = _function_body(setup, "_removeObsoleteStorage_")
    setup_application = _function_body(setup, "setupApplication")

    for sheet_name in (
        "REPORT_JOBS",
        "_TRANSFER_STAGING",
        "HELIX_ITEMS",
        "INSIGHTS_LEARNING",
        "SOURCES",
        "ISSUES",
        "HELIX_LINKS",
        "NOTES",
        "INGEST_RUNS",
    ):
        assert f"'{sheet_name}'" in setup
    assert "_sameHeaders_(_sheetHeaders_(sheet), LEGACY_CONTRACT_HEADERS[sheetName])" in (
        reset_collisions
    )
    assert "ss.deleteSheet(sheet)" in reset_collisions
    assert "OBSOLETE_CONFIG_KEYS.forEach" in remove_obsolete
    assert setup_application.index("_resetLegacyContractCollisions_(ss)") < (
        setup_application.index("Object.keys(CONTRACTS).forEach")
    )
    assert setup_application.index("_removeObsoleteStorage_(ss)") > (
        setup_application.index("Object.keys(CONTRACTS).forEach")
    )
    assert "_seedDefaultNewsletterRecipients_" not in setup
    assert "report_drive_folder" not in remove_obsolete


def test_setup_keeps_the_control_sheet_visible() -> None:
    setup_application = _function_body(_source("90_Setup.gs"), "setupApplication")

    show_control = "if (controlSheet && controlSheet.isSheetHidden()) controlSheet.showSheet()"
    hide_other_contracts = "sheet.getName() !== RADAR.sheets.config"
    assert show_control in setup_application
    assert hide_other_contracts in setup_application
    assert setup_application.index(show_control) < setup_application.index(hide_other_contracts)


def test_cloud_transfer_is_strict_desktop_authoritative_v4() -> None:
    config = _source("00_Config.gs")
    adapters = _source("20_Adapters.gs")

    assert re.search(r"transferVersion:\s*3\b", config)
    assert "desktop-authoritative-v4" in config
    assert "data/projection.json" in adapters
    assert "artifacts/period_followup.pptx" in adapters
    assert "data/issues.json" not in adapters
    assert "data/helix.json" not in adapters
    assert "insights_learning.json" not in adapters
    assert "_validateNoCloudActionsDeep_" in adapters
    assert "issue_uid compuesto y único" in adapters
    snapshots = _source("25_MaterializedSnapshots.gs")
    current_record = _function_body(snapshots, "_isCurrentSnapshotRecord_")
    assert "RADAR.projectionContract" in current_record
    assert "RADAR.projectionVersion" in current_record
    assert "_isMaterializedSnapshotRecord_(record)" in _function_body(
        snapshots, "_snapshotRecordById_"
    )
    assert "_isCurrentSnapshotRecord_(record)" in _function_body(
        snapshots, "_activeSnapshotRecordForScope_"
    )


def test_newsletter_and_shared_links_keep_their_immutable_snapshot() -> None:
    newsletter_context = _function_body(_source("56_Newsletter.gs"), "_newsletterContext_")
    garbage_collection = _function_body(
        _source("25_MaterializedSnapshots.gs"), "_garbageCollectSnapshots_"
    )

    assert "_snapshotRecordById_(report.snapshot_id, true)" in newsletter_context
    assert "_activeSnapshotRecordForScope_" not in newsletter_context
    shared_context = _function_body(_source("59_SharedAccess.gs"), "_sharedReportContext_")
    assert "expires_at" not in shared_context
    assert "_deleteRecord_" not in garbage_collection
    assert "_trashDriveFileQuietly_" not in garbage_collection


def test_dashboard_rpc_cannot_accept_incident_filters_or_recalculate_business_rules() -> None:
    materialized = _source("25_MaterializedSnapshots.gs")
    normalizer = _function_body(materialized, "_normalizeMaterializedRequest_")
    dashboard = _function_body(materialized, "_dashboardPayload_")

    for forbidden in (
        "status",
        "priority",
        "assignee",
        "functionality",
        "quincenalScope",
        "openOnly",
        "search",
        "issueKeys",
    ):
        assert re.search(rf"\b{forbidden}\b", normalizer) is None

    assert re.search(r"materialized|projection|snapshot", dashboard, re.IGNORECASE)
    for forbidden_helper in (
        "_computeMetrics_",
        "_insightsPayload_",
        "_issueRows_",
        "_reportingWindow_",
        "_applyFilters_",
    ):
        assert forbidden_helper not in dashboard

    all_server_code = "\n".join(
        path.read_text(encoding="utf-8") for path in sorted(APPS_SCRIPT.glob("*.gs"))
    )
    for obsolete_helper in (
        "_computeMetrics_",
        "_reportingWindow_",
        "_applyIssueFilters_",
    ):
        assert obsolete_helper not in all_server_code


def test_cloud_ui_has_no_incident_filter_controls_or_filter_drilldowns() -> None:
    app = _source("App.html")
    for obsolete_identifier in (
        "dashboardFilters",
        "quincenalScope",
        "issuesSearch",
        "insightsStatus",
        "insightsPriority",
        "insightsFunctionality",
        "insightFilterCombo",
        "applyDashboardFilters",
    ):
        assert obsolete_identifier not in app


def test_newsletter_links_the_native_slides_without_attaching_the_pptx() -> None:
    newsletter = _source("56_Newsletter.gs")
    report_storage = _source("55_PeriodReport.gs")

    assert "Content-Disposition: attachment" not in newsletter
    assert "_newsletterMimeBytes_" not in newsletter
    assert "_exactReportBlob_" not in newsletter + report_storage
    assert "Abrir presentación" in newsletter
    assert "context.record.slides_url" in newsletter


def test_snapshot_parts_are_sectional_integrity_checked_and_sheet_safe() -> None:
    materialized = _source("25_MaterializedSnapshots.gs")
    writer = _function_body(materialized, "_appendSnapshotParts_")
    reader = _function_body(materialized, "_loadSnapshotPart_")

    assert "base64Encode" in writer
    assert "'b64:'" in writer
    assert "base64Decode" in reader
    assert "chunk_sha256" in reader
    assert "descriptor.sha256" in reader
    assert "MATERIALIZED_PARTS" in _source("00_Config.gs")


def test_compact_trends_are_rehydrated_from_overview_during_materialization() -> None:
    materialized = _function_body(_source("25_MaterializedSnapshots.gs"), "_projectionPartValues_")

    assert "overviewChartsById" in materialized
    assert "if (stored.chart)" in materialized
    assert "delete chart.insights" in materialized
    assert "Object.assign({}, stored, { chart: chart })" in materialized


def test_issue_detail_uses_scope_and_composite_identity() -> None:
    main = _function_body(_source("10_Main.gs"), "getIssueDetail")
    app = _source("App.html")

    assert "scopeKey" in main
    assert "issueUid" in main
    assert "issueKey" not in main
    assert "issueUid" in app
    assert re.search(
        r"getIssueDetail'\s*,\s*\{\s*scopeKey:\s*state\.scopeKey,\s*issueUid",
        app,
    )


def test_legacy_cloud_calculators_admin_and_report_queues_are_removed() -> None:
    all_code = "\n".join(
        path.read_text(encoding="utf-8")
        for path in sorted(APPS_SCRIPT.glob("*"))
        if path.is_file() and path.name != "BrandAssets.html"
    )
    for obsolete in (
        "_computeMetrics_",
        "_reportingWindow_",
        "_applyIssueFilters_",
        "processReportGenerationQueue",
        "runReportGenerationWatchdog",
        "_getHealthStatus_",
        "adminClearCaches",
        "_ensureContractSheet_",
        "_replaceRecords_",
        "_newsletterScopeKey_",
        "_rebuildApplicationCaches_",
        "_seedDefaultNewsletterRecipients_",
        "listReportDriveFolders",
        "_reportFolderList_",
    ):
        assert obsolete not in all_code


def test_admin_controls_are_revealed_only_after_an_admin_bootstrap() -> None:
    app = _source("App.html")
    design = _source("Views.html")
    main = _source("10_Main.gs")
    assert re.search(r"\.admin-only\s*\{\s*display: none !important;", design)
    assert re.search(r"\.is-admin \.admin-only\s*\{\s*display: inline-flex !important;", design)
    assert "isAdmin() && !isShared() ? 'is-admin' : ''" in app
    assert 'id="workspaceCountry" class="geography-tabs"' in _source("Index.html")
    assert "countryField.classList.toggle('hidden', isShared() || !countries.length)" in app
    assert "isShared() || countries.length <= 1" in app
    assert "_requireAdmin_()" in _function_body(main, "validateTransferImport")
    assert "_requireAdmin_()" in _function_body(main, "commitTransferImport")


def test_report_folder_is_global_and_blocks_validation_when_missing() -> None:
    main = _source("10_Main.gs")
    report = _source("55_PeriodReport.gs")

    assert "_configuredReportDriveFolder_();" in _function_body(main, "validateTransferImport")
    assert "_configuredReportDriveFolder_()" in _function_body(main, "_publishDecodedTransfer_")
    assert "_setConfig_(" in _function_body(report, "saveReportDriveFolder")
    assert "'REPORT_DRIVE_FOLDER'" in _function_body(report, "saveReportDriveFolder")
    assert "_preferenceMap_" not in _function_body(main, "_publishDecodedTransfer_")
    assert "function savePreference" not in main
    assert "USER_PREFS" not in _source("00_Config.gs")
    assert "window.localStorage" in _source("App.html")


def test_every_boot_starts_on_overview_without_persisting_last_panel() -> None:
    app = _source("App.html")
    boot = _function_body(app, "boot")
    preferences = _function_body(app, "schedulePreferenceSave")

    assert "state.panel = 'overview';" in boot
    assert "state.route = 'dashboard';" in boot
    assert "state.page = 1;" in boot
    assert "local.panel" not in boot
    assert "panel: state.panel" not in preferences


def test_newsletter_recipients_persist_by_scope_across_new_reports() -> None:
    config = _source("00_Config.gs")
    newsletter = _source("56_Newsletter.gs")
    setup = _source("90_Setup.gs")
    app = _source("App.html")
    save_recipient = _function_body(newsletter, "saveNewsletterRecipient")
    recipient_contract = config[
        config.index("NEWSLETTER_RECIPIENTS:") : config.index("NEWSLETTER_AUDIT:")
    ]
    active_recipients = _function_body(newsletter, "_newsletterRecipientsForScope_")

    assert "['scope_key', 'string', true]" in recipient_contract
    assert "report_id" not in recipient_contract
    assert "snapshot_id" not in recipient_contract
    assert "reportId" in save_recipient
    assert "report.scopeKey + '::' + email" in save_recipient
    assert "scope_key: report.scopeKey" in save_recipient
    assert "email.endsWith('@' + RADAR.allowedDomain)" in save_recipient
    assert "displayName" not in save_recipient
    assert "_assertExactFields_(input, ['reportId', 'email', 'active']" in save_recipient
    assert "return _newsletterSettingsPayload_()" not in save_recipient
    assert "row.active === true" in active_recipients
    assert "_newsletterRecipientsForScope_(report.scopeKey)" in newsletter
    assert "_normalizeNewsletterRecipientStorage_();" in setup
    assert "actual.length > expected.length" in setup
    assert "clearContent();" in setup
    subscriptions = _function_body(app, "bindSubscriptions")
    settings = _function_body(app, "renderSettings")
    update = _function_body(app, "applyNewsletterRecipient")
    assert "report.scopeKey, report" in subscriptions
    assert "row.scopeKey === subscriberFilters.scope" in subscriptions
    assert "byScope.get(row.scopeKey)?.reportId" in subscriptions
    assert "byScope.get(row.scopeKey).reportId" in subscriptions
    assert 'value="${UI.escape(scope.scopeKey)}"' in settings
    assert "item.recipientUid === recipient.recipientUid" in update


def test_subscription_ui_resolves_current_report_by_scope_and_updates_recipient() -> None:
    app = _source("App.html")
    script = (
        "function applyNewsletterRecipient(recipient) {"
        + _function_body(app, "applyNewsletterRecipient")
        + "}\nfunction bindSubscriptions(newsletter) {"
        + _function_body(app, "bindSubscriptions")
        + r"""}
const assert = require('node:assert/strict');
const email = 'reader@example.test';
const reports = [
  {scopeKey: 'argentina::*::contact-center:BEI', reportId: 'new-bei', label: 'BEI'},
  {scopeKey: 'argentina::*::contact-center:PYME', reportId: 'new-pyme', label: 'PYME'}
];
const recipients = reports.map(report => ({
  recipientUid: report.scopeKey + '::' + email, scopeKey: report.scopeKey,
  scopeLabel: report.label, email, active: true
}));
const newsletter = {reports, recipients, audit: [], sender: {ready: true}};
const state = {newsletterSettings: newsletter};
const adminPageSize = 10;
let subscriberPage = 0, subscriberFilters = {query: '', status: '', scope: ''};
let filterOptions;
const nodes = new Map();
const $ = id => {
  if (!nodes.has(id)) nodes.set(id, {
    classList: {add() {}, remove() {}}, focus() {}, scrollIntoView() {},
    querySelector: () => ({})
  });
  return nodes.get(id);
};
const window = {
  RadarFilters: {create(_root, options) {filterOptions = options; return {render() {}};}},
  confirm: () => true
};
const UI = {escape: String, formatNumber: String, empty: () => '', message() {}};
const renderAdminPagination = (_id, _count, page) => page;
const renderSettings = async () => {};
const calls = [];
const RPC = {async call(name, payload) {
  assert.equal(name, 'saveNewsletterRecipient');
  calls.push(payload);
  const report = reports.find(item => item.reportId === payload.reportId);
  assert.ok(report);
  return {
    recipientUid: report.scopeKey + '::' + payload.email, scopeKey: report.scopeKey,
    scopeLabel: report.label, email: payload.email, active: payload.active
  };
}};
(async () => {
  bindSubscriptions(newsletter);
  assert.match($('admin-subscribers').innerHTML, /BEI/);
  assert.match($('admin-subscribers').innerHTML, /PYME/);
  filterOptions.commit({query: '', scope: reports[0].scopeKey, status: ''});
  assert.match($('admin-subscribers').innerHTML, /BEI/);
  assert.doesNotMatch($('admin-subscribers').innerHTML, /PYME/);
  const action = name => ({target: {closest: () => ({dataset: {action: name, index: '0'}})}});
  await $('admin-subscribers').onclick(action('edit'));
  assert.equal($('admin-subscriber-email').value, email);
  assert.equal($('admin-subscriber-email').readOnly, true);
  assert.equal($('admin-subscriber-report').disabled, true);
  assert.equal($('admin-subscriber-report').value, 'new-bei');
  $('admin-newsletter-enabled').checked = false;
  await $('recipientForm').onsubmit({preventDefault() {}});
  assert.deepEqual(calls, [{reportId: 'new-bei', email, active: false}]);
  assert.equal(newsletter.recipients.length, 2);
  assert.equal(newsletter.recipients[0].active, false);
  assert.equal(newsletter.recipients[1].active, true);
  filterOptions.commit({query: '', scope: reports[1].scopeKey, status: ''});
  await $('admin-subscribers').onclick(action('delete'));
  assert.deepEqual(calls[1], {reportId: 'new-pyme', email, active: false});
  assert.equal(newsletter.recipients.length, 2);
  assert.equal(newsletter.recipients[1].active, false);
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
    )
    result = subprocess.run(["node", "-"], input=script, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr


def test_newsletter_recipient_ui_is_email_only() -> None:
    app = _source("App.html")

    form = re.search(r'<form id="recipientForm">(.*?)</form>', app, re.S)
    assert form is not None
    inputs = re.findall(r"<input\b[^>]*>", form.group(1))
    assert len(inputs) == 2
    assert 'id="admin-subscriber-email"' in inputs[0]
    assert 'type="email"' in inputs[0]
    assert "required" in inputs[0]
    assert 'id="admin-newsletter-enabled"' in inputs[1]
    assert 'type="checkbox"' in inputs[1]
    assert "recipientDisplayName" not in app
    assert "Nombre visible" not in app
    assert "Nombre y apellidos" not in app
    assert "data-display-name" not in app


def test_final_newsletter_requires_a_successful_test_by_connected_admin() -> None:
    newsletter = _source("56_Newsletter.gs")
    sender = _function_body(newsletter, "sendPeriodNewsletter")
    status = _source("57_ReportAutomation.gs")
    app = _source("App.html")

    assert "_newsletterTestWasSentBy_(reportId, user.email)" in sender
    assert "'NEWSLETTER_TEST_REQUIRED'" in sender
    assert "newsletterTested" in status
    assert "job.newsletterTested && !job.newsletterSent" in app
    assert ": 'Enviar newsletter';" in app
    assert "Envía primero una prueba" not in app
    assert "dataset.sending" in app


def test_newsletter_requires_the_verified_mailbox_and_uses_a_geographic_sender_name() -> None:
    config = _source("00_Config.gs")
    newsletter = _source("56_Newsletter.gs")
    identity = _function_body(newsletter, "_newsletterSenderIdentity_")
    sender = _function_body(newsletter, "sendPeriodNewsletter")
    app = _source("App.html")

    assert "corporateBrand: 'BBVA Banca de Empresas e Instituciones'" in config
    assert "newsletterFrom: 'bug-resolution-radar.group@bbva.com'" in config
    assert "Gmail.Users.Settings.SendAs.list('me')" in identity
    assert "verificationStatus === 'accepted'" in identity
    assert "'NEWSLETTER_SENDER_UNAVAILABLE'" in sender
    assert "const senderName = _newsletterSenderName_(context.record.country);" in sender
    assert "return RADAR.appName + ' - ' + geography;" in newsletter
    assert "_newsletterEncodedHeader_(senderName)" in newsletter
    assert "function revalidateNewsletterSender" in newsletter
    assert "_cachePutJson_" in identity
    assert "@bug-resolution-radar.bbva.com" in newsletter
    assert "_newsletterDeliver_(pendingRecipients, subject, rendered, sender, senderName)" in sender
    assert "_newsletterPreviouslyDeliveredRecipients_" in newsletter
    assert "deliveries.length ? 'partial' : 'failed'" in sender
    assert "newsletterSenderReady" in app
    assert "Revalidar buzón" in app
    assert "NEWSLETTER_SENDER_UNAVAILABLE" in _source("99_Core.gs")
    assert "GmailApp" not in newsletter
    assert "MailApp" not in newsletter
    assert "voc-commercial.group@bbva.com" not in newsletter + config


def test_newsletter_and_webapp_apply_the_corporate_brand_and_bbva_email_hierarchy() -> None:
    newsletter = _function_body(_source("56_Newsletter.gs"), "_newsletterRender_")
    index = _source("Index.html")
    design = _source("DesignSystem.html")

    assert "BBVA Banca de Empresas e Instituciones" in index
    assert 'class="bbva-logo"' in index
    assert 'class="bia-brand"' in index
    assert ".topbar" in design
    assert ".footer" in design
    for expected in (
        "scopeLabel",
        "Resultado correspondiente al seguimiento de incidencias de la última quincena:",
        "Discrepancias estados finalistas",
        "Información generada a ",
        "Backlog abierto",
        "Creadas",
        "Cerradas",
        "Resolución",
        "Abrir presentación",
        "Abrir Radar",
        "Abrir cuadro JIRA",
        "BBVA Banca de Empresas e Instituciones",
        "@media only screen and (max-width:620px)",
    ):
        assert expected in newsletter
    assert "newsletter.focusRollups" in newsletter
    assert "const focusSection = focusRows" in newsletter
    assert "focusSection +" in newsletter
    assert "rollups.length ?" in newsletter
    assert "DESIGN_TOKENS.radius.container" in newsletter
    assert "_newsletterEmailFont_(DESIGN_TOKENS.font.webBody)" in newsletter


def test_executive_signal_colors_are_consistent_in_webapp_and_newsletter() -> None:
    design = _source("Views.html")
    newsletter = _function_body(_source("56_Newsletter.gs"), "_newsletterRender_")

    assert (
        '.evolution-hero[data-tone="positive"]{ --evolution-accent:var(--color-primary-text-positive); }'
        in design
    )
    assert (
        '.evolution-hero[data-tone="mixed"]{ --evolution-accent:var(--color-primary-text-warning); }'
        in design
    )
    assert (
        '.evolution-hero[data-tone="negative"]{ --evolution-accent:var(--color-primary-text-alert); }'
        in design
    )
    assert "evolution.tone === 'positive'" in newsletter
    assert "evolution.tone === 'negative'" in newsletter
    assert "color.warningStrong" in newsletter


def test_newsletter_uses_the_market_pulse_gmail_api_delivery_contract() -> None:
    manifest = json.loads(_source("appsscript.json"))
    newsletter = _source("56_Newsletter.gs")

    services = manifest["dependencies"]["enabledAdvancedServices"]
    assert {"userSymbol": "Gmail", "version": "v1", "serviceId": "gmail"} in services
    assert "https://www.googleapis.com/auth/gmail.send" in manifest["oauthScopes"]
    assert "https://www.googleapis.com/auth/gmail.settings.basic" in manifest["oauthScopes"]
    assert "https://www.googleapis.com/auth/script.send_mail" not in manifest["oauthScopes"]
    assert "https://mail.google.com/" not in manifest["oauthScopes"]
    assert "Gmail.Users.Messages.send({ raw: message.raw }, 'me')" in newsletter
    assert "multipart/alternative" in newsletter
    assert "multipart/mixed" not in newsletter
    assert "Content-Disposition: attachment" not in newsletter


def test_materialized_insight_variants_keep_the_desktop_payload_shape() -> None:
    materialized = _function_body(
        _source("25_MaterializedSnapshots.gs"), "_materializedViewPayload_"
    )
    app = _source("App.html")

    assert "insights[activeId] = selected" in materialized
    assert "else insights[activeId]" in materialized
    for expected in (
        "renderFunctionalityInsight",
        "renderDuplicatesInsight",
        "renderFinalistInsight",
        "renderPeopleInsight",
        "Corte por origen seleccionado",
    ):
        assert expected in app
    for forbidden in (
        "insightsStatus",
        "insightsPriority",
        "insightsFunctionality",
    ):
        assert forbidden not in app


def test_period_summary_keeps_kpis_separate_from_issue_lists_and_insight_click_is_atomic() -> None:
    app = _source("App.html")
    summary = app[
        app.index("data.periodSummary.cards.map") : app.index("data.periodSummary.groups || []")
    ]
    open_insight = _function_body(app, "commitFilters")

    assert "issueList(" not in summary
    assert "data-delta-kind" in summary
    assert "const epoch = ++state.navigationEpoch" in open_insight
    assert "await refreshScopeSelection(epoch)" in open_insight
    assert "availableInsights.includes(values.insightsId)" in open_insight


def test_webapp_version_is_explicit_and_registered_automatically() -> None:
    config = _source("00_Config.gs")
    administration = _source("58_Administration.gs")
    main = _source("10_Main.gs")
    setup = _source("90_Setup.gs")

    assert re.search(r"appVersion:\s*'\d{4}\.\d{2}\.\d{2}\.\d+'", config)
    register = _function_body(administration, "registerAppVersion")
    assert "_registerAppVersion_(user.email)" in register
    assert "RPC.call('registerAppVersion')" in _source("App.html")
    assert "_registerAppVersion_" not in _function_body(main, "getBootstrap")
    assert "'APP_VERSION'" in _function_body(administration, "_registerAppVersion_")
    assert "RADAR.appVersion" in _function_body(setup, "setupApplication")
    assert "version: RADAR.appVersion" in _function_body(main, "getBootstrap")


def test_origin_picker_is_restricted_to_authorized_country_scopes() -> None:
    app = _source("App.html")
    script = ""
    for name, args in [
        ("countryScopes", "country"),
        ("aggregateScope", "scopes"),
        ("filterValues", ""),
        ("initialFilterValues", ""),
        ("commitFilters", "values, action"),
    ]:
        prefix = "async " if name == "commitFilters" else ""
        script += f"{prefix}function {name}({args}) {{" + _function_body(app, name) + "}\n"
    script += r"""
const assert = require('node:assert/strict');
const scopes = [
  {country: 'Argentina', scopeKey: 'ar::*', scopeMode: 'country', contactCenterEnabled: true},
  {country: 'Argentina', scopeKey: 'ar::core', scopeMode: 'source', contactCenterEnabled: true},
  {country: 'Argentina', scopeKey: 'ar::senda', scopeMode: 'source', contactCenterEnabled: true},
  // The key of a one-source aggregate is not suffixed with ::*.
  {country: 'España', scopeKey: 'es::core', scopeMode: 'country'},
  {country: 'México', scopeKey: 'mx::core', scopeMode: 'source'}
];
const state = {scopeKey: 'ar::senda', bootstrap: {scopes, initialState: {}},
  contactCenter: 'BEI', navigationEpoch: 0, page: 4, trendChart: '', insightsId: ''};
let admin = true, shared = false;
const isAdmin = () => admin, isShared = () => shared;
const currentScope = () => scopes.find(scope => scope.scopeKey === state.scopeKey);
const $ = () => ({options: []});
const trackEvent = () => {};
const refreshScopeSelection = async epoch => assert.equal(epoch, state.navigationEpoch);
(async () => {
  assert.equal(aggregateScope(countryScopes('España')).scopeKey, 'es::core');
  // The country mode is authoritative even when a different origin was submitted.
  await commitFilters({...filterValues(), scopeMode: 'country', scope: 'mx::core'});
  assert.equal(state.scopeKey, 'ar::*');
  assert.equal(state.contactCenter, 'BEI');
  assert.equal(state.page, 1);
  assert.equal(filterValues().scopeMode, 'country');
  assert.equal(initialFilterValues().scopeMode, 'country');
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'mx::core'});
  assert.equal(state.scopeKey, 'ar::*');
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'ar::*'});
  assert.equal(state.scopeKey, 'ar::*');
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'ar::senda'});
  assert.equal(state.scopeKey, 'ar::senda');
  // An aggregate cannot be created for a country without one.
  state.scopeKey = 'mx::core';
  await commitFilters({...filterValues(), scopeMode: 'country'});
  assert.equal(state.scopeKey, 'mx::core');
  state.scopeKey = 'es::core';
  assert.equal(initialFilterValues().scopeMode, 'country');
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'es::core'});
  assert.equal(state.scopeKey, 'es::core');
  // Neither viewer nor shared link may switch an authorized scope.
  state.scopeKey = 'ar::*'; admin = false;
  assert.equal(initialFilterValues().scopeMode, 'country');
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'ar::core'});
  assert.equal(state.scopeKey, 'ar::*');
  admin = true; shared = true;
  await commitFilters({...filterValues(), scopeMode: 'source', scope: 'ar::core'});
  assert.equal(state.scopeKey, 'ar::*');
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_dashboard_cache_loads_variants_on_demand_without_eager_bundle_rpc() -> None:
    main = _source("10_Main.gs")
    app = _source("App.html")
    sheets = _source("40_Sheets.gs")
    cache = _source("Cache.html")

    assert "function getDashboardViewBundle" not in main
    assert "RPC.call('getDashboardViewBundle'" not in app
    assert "state.memory.set(key, payload)" in app
    assert "const operationBudgetMs = 500" in cache
    assert "_recordsCacheEnabled_" in sheets
    assert "RADAR.sheets.snapshotParts" in _function_body(sheets, "_recordsCacheEnabled_")


def test_webapp_dark_mode_preserves_market_brand_header() -> None:
    design = _source("DesignSystem.html")
    light, dark = design.split(':root[data-theme="dark"]', 1)
    assert "--color-primary-bg-main:#001391;" in light
    assert "--color-brand-on-header:#ffffff;" in light
    assert "--color-primary-bg-alternative:#11192d;" in dark
    assert "--color-primary-bg-surface:#000519;" in dark
    assert "--color-primary-text-main:#f7f8f8;" in dark
    assert ".topbar{color:var(--color-brand-on-header)}" in design
    assert ".footer{background:var(--color-brand-footer)" in design


def test_ingestion_invalidates_versioned_caches_without_eager_view_warming() -> None:
    main = _function_body(_source("10_Main.gs"), "commitTransferImport")
    app = _source("App.html")
    cache = _source("Cache.html")

    assert "_invalidateCaches_()" in main
    assert "_warmSnapshotViews_" not in main
    assert "function _warmSnapshotViews_" not in _source("25_MaterializedSnapshots.gs")
    assert "cacheGeneration: state.bootstrap.app.cacheEpoch" in app
    assert "scopeVersion: scope.dataVersion" in app
    assert "key.cacheGeneration !== current.cacheGeneration" in cache
    assert "key.scopeVersion" in cache


def test_cloud_removes_retired_views_and_generative_newsletter_code() -> None:
    cloud_code = "\n".join(
        path.read_text(encoding="utf-8")
        for path in sorted(APPS_SCRIPT.glob("*"))
        if path.is_file() and path.name != "BrandAssets.html"
    )
    folded = cloud_code.casefold()
    assert "data-contact-center-panel" in _source("Index.html")
    assert "opshealth" not in folded
    assert "salud operativa" not in folded
    runtime_newsletter = _source("56_Newsletter.gs").casefold()
    assert "gemini" not in runtime_newsletter
    assert "urlfetchapp" not in _source("56_Newsletter.gs").casefold()
    assert "properties.deleteproperty(key)" in _source("90_Setup.gs").casefold()


def test_domain_access_and_configuration_are_separated_by_role() -> None:
    manifest = json.loads(_source("appsscript.json"))
    main = _source("10_Main.gs")
    index = _source("Index.html")

    assert manifest["webapp"] == {"access": "DOMAIN", "executeAs": "USER_DEPLOYING"}
    require_user = _function_body(main, "_requireUser_")
    assert "email.endsWith('@' + RADAR.allowedDomain)" in _function_body(main, "_domainViewer_")
    assert "? 'admin' : 'viewer'" in require_user
    assert "_upsertRecord_" not in require_user
    assert "user && user.active === true" in require_user
    assert "email.split('@')[0]" in _function_body(main, "_domainViewer_")
    assert "user.role === 'admin'" in _function_body(main, "_requireAdmin_")
    assert 'id="workspaceSourceField"' in index
    assert 'id="workspaceCountry" class="geography-tabs"' in index
    reports_button = re.search(r'<button class="([^"]*)" data-route="reports"[^>]*>', index)
    assert reports_button is not None
    assert "admin-only" not in reports_button.group(1).split()
    assert 'class="nav-button admin-only" data-route="settings"' in index
    assert "const canSwitchScope = isAdmin() && !isShared();" in _function_body(
        _source("App.html"), "syncScope"
    )
    viewer_manifest = _function_body(main, "_viewerWorkspaceManifest_")
    assert "latestByCountry" in viewer_manifest
    workspace_manifest = _function_body(
        _source("25_MaterializedSnapshots.gs"), "_workspaceManifest_"
    )
    assert "slidesUrl: _text_(record.slides_url)" in workspace_manifest
    app = _source("App.html")
    assert "button.dataset.route === 'reports' && !isAdmin() && !isShared()" in app
    assert "window.open(slidesUrl, '_blank', 'noopener,noreferrer')" in app
    assert "activatedAt > currentActivatedAt" in viewer_manifest
    assert "_workspaceManifestForUser_(user)" in _function_body(main, "getBootstrap")
    assert "_requireScopeAccess_(user, request && request.scopeKey)" in _function_body(
        main, "queryDashboard"
    )
    assert "_requireScopeAccess_(user, input.scopeKey)" in _function_body(main, "getIssueDetail")


def test_domain_viewer_receives_latest_snapshot_per_country_in_country_order() -> None:
    script = (
        _source("10_Main.gs")
        + r"""
function _text_(value) { return value == null ? '' : String(value); }
function _date_(value) { const date = new Date(value); return isNaN(date) ? null : date; }
const manifest = {
  scopes: [
    { scopeKey: 'mx::old', country: 'México', sourceIds: ['mx-old'], dataVersion: '1', activatedAt: '2026-08-01T10:00:00Z' },
    { scopeKey: 'es::new', country: 'España', sourceIds: ['es-new'], dataVersion: '3', activatedAt: '2026-09-02T10:00:00Z' },
    { scopeKey: 'mx::new', country: 'México', sourceIds: ['mx-new'], dataVersion: '2', slidesUrl: 'https://docs.google.com/presentation/d/mx-new/edit', activatedAt: '2026-09-01T10:00:00Z' },
    { scopeKey: 'es::old', country: 'España', sourceIds: ['es-old'], dataVersion: '1', activatedAt: '2026-08-02T10:00:00Z' }
  ],
  sources: [
    { country: 'México', source_id: 'mx-old' },
    { country: 'España', source_id: 'es-new' },
    { country: 'México', source_id: 'mx-new' },
    { country: 'España', source_id: 'es-old' }
  ]
};
console.log(JSON.stringify(_viewerWorkspaceManifest_(manifest)));
"""
    )
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr
    viewer = json.loads(result.stdout)
    assert viewer["countries"] == ["España", "México"]
    assert [scope["scopeKey"] for scope in viewer["scopes"]] == ["es::new", "mx::new"]
    assert viewer["scopeVersions"] == {"es::new": "3", "mx::new": "2"}
    assert viewer["scopes"][1]["slidesUrl"] == "https://docs.google.com/presentation/d/mx-new/edit"
    assert [source["source_id"] for source in viewer["sources"]] == ["es-new", "mx-new"]


def test_admin_console_covers_health_drive_newsletter_analytics_and_summary_charts() -> None:
    administration = _source("58_Administration.gs")
    newsletter = _source("56_Newsletter.gs")
    app = _source("App.html")

    for rpc in (
        "getAdminConsole",
        "recordAnalyticsEvents",
        "getAnalyticsReport",
        "getUsageAnalytics",
        "saveSummaryChartIds",
    ):
        assert f"function {rpc}" in administration
    assert "Picker" not in administration + app
    assert "folderReference" in app
    assert "recipientForm" in app
    assert "Alta manual" in app
    assert "weekOverWeekPct" in administration
    assert "body_text" in _source("00_Config.gs")
    assert "slides_url" in _source("00_Config.gs")
    assert "_newsletterSenderIdentity_" in newsletter
    assert "sender.ready" in newsletter
    assert "context.newsletter.draft.subject" in newsletter
    for label in (
        "Panel de control",
        "Logs",
        "Histórico de envíos",
        "Telemetría",
        "Almacenamiento y Archivos",
        "Configuración de negocio",
        "Suscripciones",
        "Adopción",
        "Analítica",
        "Gráficos de Resumen",
        "Actualizar y descargar JSON de telemetría",
    ):
        assert label in app
    assert "Fuentes JIRA" not in app
    assert "_requireAdmin_();" in _function_body(administration, "getUsageAnalytics")


def test_analytics_export_flushes_pending_events_and_is_self_describing() -> None:
    administration = _function_body(_source("58_Administration.gs"), "getAnalyticsReport")
    app = _source("App.html")

    assert "await deadline(flushAnalytics()" in app
    assert "captureMode: 'export'" in app
    assert app.index("await deadline(flushAnalytics()") < app.index("captureMode: 'export'")
    for field in (
        "schemaVersion: '2.2'",
        "generatedAt: generatedAt",
        "queryStartAt:",
        "queryEndAt:",
        "dataAsOf:",
        "matchingRows: rows.length",
        "includedRows: detailRows.length",
        "rowsTruncated: rows.length > detailLimit",
        "invalidTimestampRows:",
        "futureTimestampRowsExcluded:",
        "summaryCompleteForWindow: allRows.length < 50000",
        "canonicalization: 'JSON con claves de objeto ordenadas alfabéticamente, sin integrity'",
    ):
        assert field in administration
    assert "summary: 'Calculado con todos los eventos conservados" in administration
    assert "duration: 'averageDurationMs y p95DurationMs excluyen" in administration
    assert "_analyticsCanonicalJson_(report)" in administration
    assert "item instanceof Date" in _source("58_Administration.gs")
    assert "captureMode === 'export' ? 2000 : 100" in administration
    assert "unversionedEvents" in administration
    assert "versionAttribution" in administration
    assert "legacy-unknown" in administration


def test_app_open_is_flushed_immediately_and_failed_telemetry_is_retried() -> None:
    app = _source("App.html")
    boot = _function_body(app, "boot")
    flush = _function_body(app, "flushAnalytics")

    assert "trackEvent('app_open'" in boot
    assert "flushAnalytics()," in boot
    assert boot.index("trackEvent('app_open'") < boot.index("flushAnalytics(),")
    assert "scheduleAnalyticsFlush();" in flush
    assert "function scheduleAnalyticsFlush" in app
    assert "_telemetry" in app


def test_telemetry_warning_and_report_are_admin_only() -> None:
    administration = _function_body(_source("58_Administration.gs"), "getAnalyticsReport")
    render_settings = _function_body(_source("App.html"), "renderSettings")
    design = _source("Views.html")

    assert "_requireAdmin_();" in administration
    assert "if (!isAdmin() || isShared())" in render_settings
    assert render_settings.index("if (!isAdmin() || isShared())") < render_settings.index(
        "analyticsWarning"
    )
    assert "admin-telemetry-only" in render_settings
    assert ".admin-telemetry-only{ display: none !important; }" in design
    assert ".is-admin .admin-telemetry-only{ display: grid !important; }" in design


def test_plotly_is_loaded_on_demand_and_navigation_discards_stale_responses() -> None:
    index = _source("Index.html")
    charts = _source("Charts.html")
    app = _source("App.html")

    assert "cdn.plot.ly" not in index
    assert "function loadPlotly()" in charts
    assert "document.head.appendChild(script)" in charts
    assert "navigationEpoch" in app
    assert "expectedEpoch !== state.navigationEpoch" in app
    assert "showRouteLoading" in _function_body(app, "openPanel")


def test_dashboard_cache_coalesces_requests_and_ignores_other_panel_options() -> None:
    app = _source("App.html")
    script = _source("99_Core.gs") + _source("25_MaterializedSnapshots.gs")
    for name, args in [
        ("requestKey", "request"),
        ("cacheKey", "request"),
        ("fetchDashboard", "request"),
    ]:
        prefix = "async " if name == "fetchDashboard" else ""
        script += f"\n{prefix}function {name}({args}) {{" + _function_body(app, name) + "}\n"
    script += r"""
const assert = require('node:assert/strict');
const RADAR = { defaultPageSize: 50 };
const state = {
  bootstrap: { app: { contractVersion: '8', cacheEpoch: 'e', dataVersion: 'v' },
    scopes: [{ scopeKey: 'es::*', snapshotId: 's', dataVersion: 'v' }] },
  memory: new Map(), inFlight: new Map()
};
const base = { scopeKey: 'es::*', view: 'overview', chartId: 'a', insightsId: 'b',
  page: 1, pageSize: 50, sortId: 'default' };
const other = { ...base, chartId: 'c', insightsId: 'd', page: 3 };
assert.equal(requestKey(base), requestKey(other));
assert.deepEqual(_normalizeMaterializedRequest_(base), _normalizeMaterializedRequest_(other));
for (const [view, field, value] of [['trends', 'chartId', 'z'], ['insights', 'insightsId', 'z'], ['issues', 'page', 2]]) {
  assert.notEqual(requestKey({ ...base, view }), requestKey({ ...base, view, [field]: value }));
}
assert.notEqual(requestKey(base), requestKey({ ...base, scopeKey: 'mx::*' }));
const originalKey = requestKey(base);
state.bootstrap.scopes[0].snapshotId = 'new';
assert.notEqual(originalKey, requestKey(base));
let reads = 0, calls = 0, fail = false;
const writes = [];
const PersistentCache = {
  read: async () => { reads++; await new Promise(r => setImmediate(r)); return null; },
  write: async (key, value) => { writes.push([key, value]); }
};
const RPC = { call: async () => { calls++; if (fail) throw Error('offline'); return { total: 3 }; } };
const isShared = () => false;
const deadline = promise => promise;
(async () => {
  const results = await Promise.all([fetchDashboard(base), fetchDashboard(other)]);
  assert.deepEqual(results, [{ total: 3 }, { total: 3 }]);
  assert.equal(reads, 1); assert.equal(calls, 1); assert.equal(writes.length, 1);
  assert.equal(state.inFlight.size, 0);
  await fetchDashboard(base); assert.equal(calls, 1);
  state.memory.clear(); fail = true;
  await assert.rejects(fetchDashboard(base), /offline/);
  assert.equal(state.inFlight.size, 0);
  fail = false; await fetchDashboard(base); assert.equal(calls, 3);
  state.memory.clear();
  PersistentCache.read = async () => { throw Error('IndexedDB unavailable'); };
  await fetchDashboard(base); assert.equal(calls, 4);
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
    result = subprocess.run(["node", "-"], input=script, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr


def test_transfer_staging_does_not_hold_lock_and_cleans_up_on_failure() -> None:
    script = (
        _source("10_Main.gs")
        + r"""
const assert = require('node:assert/strict');
const RADAR = { sheets: { importRuns: 'runs' } };
let locked = false, failLock = false, failAudit = false, discarded = 0;
let tokenStored = false, audited = false;
const meta = { runId: 'run', expiresAt: Date.now() + 100000 };
function _rpc_(fn) { return fn(); }
function _requireAdmin_() { return { email: 'admin' }; }
function _configuredReportDriveFolder_() {}
function _cleanupExpiredTransfers_() {}
function _decodeTransferPackage_() { return { fileName: 'sample.brr' }; }
function _transferPreview_() { return { valid: true }; }
function _uuid_() { return 'token'; }
function _nowIso_() { return new Date().toISOString(); }
function _safeJsonStringify_(value) { return JSON.stringify(value); }
function _stageDecodedTransfer_() { assert.equal(locked, false); return meta; }
function _withApplicationLock_(fn) {
  if (failLock) throw Object.assign(Error('busy'), { code: 'LOCK_TIMEOUT' });
  locked = true; try { return fn(); } finally { locked = false; }
}
const PropertiesService = { getScriptProperties: () => ({ setProperty: () => {
  assert.equal(locked, true); tokenStored = true;
} }) };
function _appendRecords_() {
  assert.equal(locked, true);
  if (failAudit) throw Error('Sheets unavailable');
  audited = true;
}
function _discardTransfer_(token, value) {
  assert.equal(token, 'token'); assert.equal(value, meta); discarded++; tokenStored = false;
}
assert.equal(validateTransferImport({}).token, 'token');
assert.equal(audited, true); assert.equal(tokenStored, true); assert.equal(discarded, 0);
failLock = true;
assert.throws(() => validateTransferImport({}), { code: 'LOCK_TIMEOUT' });
assert.equal(discarded, 1);
failLock = false; failAudit = true;
assert.throws(() => validateTransferImport({}), { code: 'TRANSFER_STAGING_FAILED' });
assert.equal(discarded, 2); assert.equal(tokenStored, false);
"""
    )
    result = subprocess.run(["node", "-"], input=script, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr


def test_idle_version_registration_skips_known_version_and_retries_failures() -> None:
    script = (
        "function runIdleMaintenance() {"
        + _function_body(_source("App.html"), "runIdleMaintenance")
        + r"""}
const assert = require('node:assert/strict');
let admin = true, shared = false, calls = 0, fail = false;
const state = { bootstrap: { administration: { appVersionRegistered: true } } };
const isAdmin = () => admin;
const isShared = () => shared;
const RPC = { call: async () => { calls++; if (fail) throw Error('offline'); } };
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  runIdleMaintenance(); await tick(); assert.equal(calls, 0);
  state.bootstrap.administration.appVersionRegistered = false;
  fail = true; runIdleMaintenance(); await tick();
  assert.equal(state.bootstrap.administration.appVersionRegistered, false);
  fail = false; runIdleMaintenance(); await tick(); assert.equal(calls, 2);
  runIdleMaintenance(); await tick(); assert.equal(calls, 2);
  state.bootstrap.administration.appVersionRegistered = false;
  admin = false; runIdleMaintenance(); shared = true; admin = true;
  runIdleMaintenance(); await tick(); assert.equal(calls, 2);
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
    )
    result = subprocess.run(["node", "-"], input=script, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr


def test_contact_center_bootstrap_reads_each_authorized_scope_flag() -> None:
    script = (
        _source("10_Main.gs")
        + r"""
function _text_(value) { return value == null ? '' : String(value); }
function _date_(value) { const date = new Date(value); return isNaN(date) ? null : date; }
const reads = [];
function _snapshotRecordById_(id) { reads.push(id); return { id: id }; }
function _snapshotReportRecords_() { return []; }
function _snapshotHeader_(record) {
  if (record.id === 'missing') throw new Error('missing');
  return { scope: {scopeMode: record.id === 'ar-new' ? 'country' : 'source'},
    semantics: record.id === 'ar-new' ? { contactCenterEnabled: true, contactCenterMaterialized: true } :
    record.id === 'mx-new' ? { contactCenterEnabled: false } :
    record.id === 'es-old' ? {} : { contactCenterEnabled: 'true' } };
}
const manifest = { scopes: [
  { scopeKey: 'ar::old', country: 'Argentina', snapshotId: 'ar-old', activatedAt: '2026-01-01' },
  { scopeKey: 'ar::new', country: 'Argentina', snapshotId: 'ar-new', activatedAt: '2026-02-01' },
  { scopeKey: 'mx::new', country: 'México', snapshotId: 'mx-new', activatedAt: '2026-02-01' },
  { scopeKey: 'es::old', country: 'España', snapshotId: 'es-old', activatedAt: '2026-02-01' },
  { scopeKey: 'co::new', country: 'Colombia', snapshotId: 'missing', activatedAt: '2026-02-01' },
  { scopeKey: 'pe::new', country: 'Perú', snapshotId: 'invalid', activatedAt: '2026-02-01' }
], sources: [] };
console.log(JSON.stringify({ countries: _contactCenterEnabledCountries_(manifest), reads: reads,
  modes: manifest.scopes.map(scope => scope.scopeMode || null) }));
"""
    )
    result = subprocess.run(["node", "-"], input=script, text=True, capture_output=True, check=True)
    response = json.loads(result.stdout)
    assert response["countries"] == ["Argentina"]
    assert response["modes"] == ["source", "country", "source", "source", None, "source"]
    assert sorted(response["reads"]) == [
        "ar-new",
        "ar-old",
        "es-old",
        "invalid",
        "missing",
        "mx-new",
    ]
    assert "_contactCenterEnabledCountries_(manifest)" in _function_body(
        _source("10_Main.gs"), "getBootstrap"
    )
    assert "_contactCenterEnabledCountries_" not in _function_body(
        _source("10_Main.gs"), "_requireScopeAccess_"
    )
    assert "_snapshotContactCenterEnabled_(header)" in _function_body(
        _source("59_SharedAccess.gs"), "getSharedBootstrap"
    )


def test_contact_center_selector_is_between_country_and_rollup_and_filters_materialized_views() -> (
    None
):
    index = _source("Index.html")
    app = _source("App.html")
    assert index.index('id="scopeFilters"') < index.index('id="workspaceCountry"')
    assert index.index('id="workspaceContactCenter"') < index.index('id="workspaceCountry"')
    assert '<option value="PYME" selected>PYME</option>' in index
    assert '<option value="BEI">BEI</option>' in index
    sync = _function_body(app, "syncScope")
    assert "active.contactCenterEnabled === true" in sync
    assert "state.contactCenter = 'PYME'" in sync
    assert "$('workspaceContactCenterField').hidden = !contactCenterEnabled" in sync
    assert "contactCenter" in _source("Domain.html")
    assert "contactCenter" in _function_body(app, "requestKey")
    assert "contactCenter" in _function_body(
        _source("25_MaterializedSnapshots.gs"), "_normalizeMaterializedRequest_"
    )


def test_contact_center_sync_scope_resets_on_country_change_and_hides_when_disabled() -> None:
    app = _source("App.html")
    script = r"""
const makeNode = () => {
  const classes = new Set();
  return { classList: {
    toggle: (key, force) => force ? classes.add(key) : classes.delete(key),
    contains: key => classes.has(key)
  }, setAttribute() {}, value: '', disabled: false, textContent: '', innerHTML: '' };
};
const nodes = new Map();
const $ = id => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); };
const document = { querySelector: selector => $(selector), querySelectorAll: () => [] };
const UI = { escape: String, formatDate: String };
const window = { RadarBrandCountry: () => "" };
const syncViewFilters = () => {};
const state = { contactCenter: 'PYME', contactCenterCountry: '', scopeKey: 'ar::*',
  bootstrap: { contactCenterEnabledCountries: ['Argentina'], scopes: [
    {country: 'Argentina', scopeKey: 'ar::*', scopeMode: 'country', scopeLabel: 'Argentina agregado', contactCenterEnabled: true},
    {country: 'Argentina', scopeKey: 'ar::core', scopeMode: 'source', scopeLabel: 'Argentina Core', contactCenterEnabled: true},
    {country: 'España', scopeKey: 'es::*', scopeMode: 'country', scopeLabel: 'España agregado'}
  ] } };
const isAdmin = () => true;
const isShared = () => false;
const currentScope = () => state.bootstrap.scopes.find(s => s.scopeKey === state.scopeKey);
const countryScopes = country => state.bootstrap.scopes.filter(s => s.country === country);
const aggregateScope = scopes => scopes.find(s => s.scopeMode === 'country') || null;
const assert = (test, name) => { if (!test) throw Error(name); };
"""
    script += "\nfunction syncScope() {" + _function_body(app, "syncScope") + "}\n"
    script += r"""
syncScope();
assert(!$('workspaceContactCenterField').hidden, 'Argentina visible');
assert($('workspaceContactCenter').value === 'PYME', 'default PYME');
assert(!$('workspaceSourceField').hidden, 'authorized origin field exists');
assert($('workspaceScopeMode').value === 'country', 'aggregate mode selected');
assert(!$('workspaceSource').innerHTML.includes('ar::*'), 'aggregate is not an origin');
state.contactCenter = 'BEI';
state.scopeKey = 'ar::core';
syncScope();
assert($('workspaceContactCenter').value === 'BEI', 'retain BEI on same country');
assert(!$('workspaceSourceField').hidden, 'authorized origin stays visible');
state.scopeKey = 'es::*';
syncScope();
assert($('workspaceContactCenterField').hidden, 'Spain hidden');
assert($('workspaceScopeMode').disabled, 'aggregate-only country cannot switch mode');
assert($('workspaceSourceField').hidden, 'no individual origin published');
state.scopeKey = 'ar::*';
syncScope();
assert($('workspaceContactCenter').value === 'PYME', 'reset on return');
state.bootstrap.scopes[0].contactCenterEnabled = false;
syncScope();
assert($('workspaceContactCenterField').hidden, 'disabled hidden');
"""
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_browser_country_defaults_to_authorized_aggregate_without_overriding_shared_scope() -> None:
    app = _source("App.html")
    script = ""
    for name, args in [
        ("aggregateScope", "scopes"),
        ("browserCountry", "scopes, languages, timeZone"),
        ("initialScopeKey", "bootstrap, shared, languages, timeZone"),
    ]:
        script += f"function {name}({args}) {{" + _function_body(app, name) + "}\n"
    script += r"""
const assert = require('node:assert/strict');
const scopes = [
  {country:'Argentina',scopeKey:'ar::core',scopeMode:'source'},
  {country:'Argentina',scopeKey:'ar::*',scopeMode:'country'},
  {country:'España',scopeKey:'es::*',scopeMode:'country'},
  {country:'México',scopeKey:'mx::core',scopeMode:'source'}
];
const bootstrap = {scopes, initialState:{scopeKey:'ar::core'}};
assert.equal(initialScopeKey(bootstrap,false,['es-AR'],'Europe/Madrid'),'ar::*');
assert.equal(initialScopeKey(bootstrap,false,['en-US','es-MX'],'Europe/Madrid'),'mx::core');
assert.equal(initialScopeKey(bootstrap,false,['es'],'America/Argentina/Cordoba'),'ar::*');
assert.equal(initialScopeKey(bootstrap,false,['es'],'Atlantic/Canary'),'es::*');
assert.equal(initialScopeKey(bootstrap,false,['en-US'],'UTC'),'es::*');
assert.equal(initialScopeKey({scopes:scopes.slice(0,2)},false,['es-MX'],'UTC'),'ar::*');
assert.equal(initialScopeKey(bootstrap,true,['es-ES'],'Europe/Madrid'),'ar::core');
assert.equal(initialScopeKey({scopes:[]},false,['es-ES'],'Europe/Madrid'),'');
"""
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_newsletter_catalog_keeps_subscriptions_without_current_report() -> None:
    script = (
        _source("56_Newsletter.gs")
        + r"""
const assert = require('node:assert/strict');
const RADAR = {sheets:{newsletterRecipients:'recipients'}};
function _text_(value) { return String(value || ''); }
function _canonicalEmail_(value) { return _text_(value).toLowerCase(); }
function _workspaceManifest_() { return {scopes:[
  {scopeKey:'mx::*',scopeLabel:'México'},
  {scopeKey:'ar::*',scopeLabel:'Argentina'},
  {scopeKey:'es::*',scopeLabel:'España'}
]}; }
function _newsletterReports_() { return [{
  scopeKey:'mx::*',baseScopeKey:'mx::*',label:'México',reportId:'mx-report'
}, {scopeKey:'es::*::contact-center:BEI',baseScopeKey:'es::*',label:'España · BEI',reportId:'es-bei'}]; }
function _readRecords_() { return [
  {scope_key:'ar::*',scope_label:'Argentina',recipient_uid:'ar::*::a@bbva.com',email:'a@bbva.com',active:true},
  {scope_key:'mx::*',scope_label:'México',recipient_uid:'mx::*::m@bbva.com',email:'m@bbva.com',active:true},
  {scope_key:'co::*',scope_label:'Colombia',recipient_uid:'co::*::c@bbva.com',email:'c@bbva.com',active:false}
]; }
function _newsletterSenderIdentity_() { return {ready:true}; }
function _newsletterAuditPayload_() { return []; }
const data = _newsletterSettingsPayload_();
assert.equal(data.recipients.length,3);
assert.equal(data.reports.length,2);
assert.deepEqual(data.scopeCatalog.map(row=>[row.label,row.reportAvailable]),[
  ['Argentina',false],['Colombia',false],['España · BEI',true],['México',true]
]);
assert.ok(!data.scopeCatalog.some(row=>row.scopeKey==='es::*'));
"""
    )
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_plotly_legend_uses_active_theme_even_with_materialized_colors() -> None:
    charts = _source("Charts.html")
    script = "function themedFigure(figure) {" + _function_body(charts, "themedFigure") + "}\n"
    script += r"""
const assert = require('node:assert/strict');
const palette = () => ({text:'#f7f8f8',surface:'#11192d',border:'#334056',transparent:'transparent',series:['#85c8ff']});
const token = () => 'Arial';
const UI = {semanticColor:()=>''};
const figure = {data:[{type:'bar',name:'Issues'}],layout:{legend:{bgcolor:'#ffffff',bordercolor:'#ddd',font:{size:13,color:'#111'},title:{text:'Estado',font:{color:'#000'}}}}};
const legend = themedFigure(figure).layout.legend;
assert.equal(legend.bgcolor,'#11192d');
assert.equal(legend.bordercolor,'#334056');
assert.equal(legend.font.color,'#f7f8f8');
assert.equal(legend.font.size,13);
assert.equal(legend.title.text,'Estado');
assert.equal(legend.title.font.color,'#f7f8f8');
assert.equal(figure.layout.legend.bgcolor,'#ffffff');
"""
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr
