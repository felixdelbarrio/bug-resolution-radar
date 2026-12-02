from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
from test_apps_script_cloud_contract import _function_body

ROOT = Path(__file__).resolve().parents[1]


def _text(relative: str) -> str:
    return (ROOT / relative).read_text(encoding="utf-8")


def test_gpc_quality_script_validates_the_real_local_webapp() -> None:
    result = subprocess.run(
        ["node", "scripts/check_gpc_quality.mjs"],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert "GPC quality gate OK" in result.stdout
    assert "WebApp local v4." in result.stdout


@pytest.fixture
def gpc_runtime(tmp_path: Path) -> Path:
    shutil.copytree(ROOT / "apps-script", tmp_path / "apps-script")
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in ("check_gpc_quality.mjs", "run_webapp_local.mjs"):
        shutil.copyfile(ROOT / "scripts" / name, scripts / name)
    return tmp_path


@pytest.mark.parametrize("retired", ["opshealth", "salud operativa", "gemini"])
def test_gpc_quality_rejects_retired_runtime(gpc_runtime: Path, retired: str) -> None:
    app = gpc_runtime / "apps-script" / "App.html"
    app.write_text(app.read_text(encoding="utf-8") + f"\n<!-- {retired} -->\n", encoding="utf-8")
    result = subprocess.run(
        ["node", "scripts/check_gpc_quality.mjs"],
        cwd=gpc_runtime,
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode != 0
    assert f"Referencia runtime retirada detectada: {retired}" in result.stderr


@pytest.mark.parametrize(
    "control",
    [
        "workspaceContactCenter",
        "workspaceScopeMode",
        "scopeFilters",
        "workspaceCountry",
        "trendChart",
        "insightsSelection",
    ],
)
def test_gpc_quality_rejects_missing_required_shell_control(
    gpc_runtime: Path, control: str
) -> None:
    index = gpc_runtime / "apps-script" / "Index.html"
    content = index.read_text(encoding="utf-8")
    assert f'id="{control}"' in content
    content = content.replace(f'id="{control}"', 'id="missingControl"')
    index.write_text(content, encoding="utf-8")
    result = subprocess.run(
        ["node", "scripts/check_gpc_quality.mjs"],
        cwd=gpc_runtime,
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode != 0
    expected = f"Index.html no satisface el contrato de arranque: {control}"
    assert expected in result.stderr


def test_kanban_and_notes_require_materialized_contact_center() -> None:
    names = ("00_Config.gs", "25_MaterializedSnapshots.gs", "99_Core.gs")
    script = "\n".join(_text(f"apps-script/{name}") for name in names)
    script += r"""
const assert = require('node:assert/strict');
function _snapshotHeader_(record) { return {semantics: record.semantics}; }
function _loadSnapshotPart_(_record, key) { return [{key}]; }
const record = {scope_key: 'argentina::*', semantics: {}};
for (const view of ['kanban', 'notes']) {
  const request = segment => _normalizeMaterializedRequest_({
    scopeKey: record.scope_key, view, contactCenter: segment
  });
  for (const semantics of [
    {},
    {contactCenterEnabled: false, contactCenterMaterialized: true},
    {contactCenterEnabled: true, contactCenterMaterialized: false}
  ]) {
    record.semantics = semantics;
    for (const segment of ['', 'PYME', 'BEI']) {
      assert.throws(() => _materializedViewPayload_(record, request(segment)),
        error => error.code === 'VIEW_NOT_MATERIALIZED');
    }
  }
  record.semantics = {contactCenterEnabled: true, contactCenterMaterialized: true};
  for (const segment of ['', 'PYME', 'BEI']) {
    const expected = segment || 'PYME';
    const response = _materializedViewPayload_(record, request(segment));
    assert.equal(response.contactCenter, expected);
    assert.deepEqual(response[view], [{key: 'contact-center/' + expected + '/' + view}]);
  }
}
"""
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )

    assert result.returncode == 0, result.stderr


def test_webapp_reports_incomplete_html_deployments_without_null_errors() -> None:
    app = _text("apps-script/App.html")

    assert "const REQUIRED_SHELL_IDS = Object.freeze([" in app
    assert "WEBAPP_SHELL_MISMATCH" in app
    assert "Publica una versión nueva incluyendo todos los archivos HTML." in app
    assert "showAccessError(error);" in app
    assert "const table = $('runsTable');" in app


def test_navigation_preserves_applied_analysis_filters_and_resets_issue_presentation() -> None:
    app = _text("apps-script/App.html")
    domain = _text("apps-script/Domain.html").removeprefix("<script>\n").removesuffix("</script>\n")
    responsive = _text("apps-script/Responsive.html")
    script = (
        "const media = {matches: false};\nconst window = {matchMedia: () => media};\n"
        + responsive.removeprefix("<script>\n").removesuffix("</script>\n")
        + domain
        + "\nfunction requestFor(panel = state.panel) {"
        + _function_body(app, "requestFor")
        + "}\nasync function openPanel(panel) {"
        + _function_body(app, "openPanel")
        + r"""}
const assert = require('node:assert/strict');
const state = {
  navigationEpoch: 0, route: 'settings', panel: 'overview', page: 3,
  scopeKey: 'argentina::*', contactCenterCountry: 'Argentina', contactCenter: 'BEI',
  insightsId: 'functionality', trendChart: 'age_buckets', issuesView: 'Table',
  dashboard: {}, memory: new Map()
};
const requests = [];
const syncNavigation = () => {};
const requestKey = JSON.stringify;
const showRouteLoading = () => {};
const renderCurrent = () => {};
const trackEvent = () => {};
const schedulePreferenceSave = () => {};
const refreshDashboard = async epoch => {
  assert.equal(epoch, state.navigationEpoch);
  assert.equal(state.route, 'dashboard');
  requests.push(requestFor());
};
(async () => {
  const panels = ['insights', 'trends', 'issues', 'overview', 'insights', 'trends'];
  for (const panel of panels) await openPanel(panel);
  assert.deepEqual(requests.map(request => request.view), panels);
  assert.equal(state.issuesView, 'Cards');
  media.matches = true;
  const compactPanels = ['issues', 'kanban', 'notes', 'insights', 'trends'];
  for (const panel of compactPanels) await openPanel(panel);
  assert.deepEqual(requests.slice(panels.length).map(request => request.view),
    ['overview', 'overview', 'overview', 'insights', 'trends']);
  media.matches = false;
  await openPanel('issues');
  assert.equal(requests.at(-1).view, 'issues');
  for (const request of requests) {
    assert.equal(request.insightsId, 'functionality');
    assert.equal(request.chartId, 'age_buckets');
    assert.equal(request.scopeKey, 'argentina::*');
    assert.equal(request.contactCenter, 'BEI');
    assert.equal(request.page, 1);
  }
  assert.equal(state.issuesView, 'Cards');
  assert.equal(state.navigationEpoch, panels.length + compactPanels.length + 1);
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
    )
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr
    bind_shell = _function_body(app, "bindShell")
    assert "if (state.route === 'settings') { state.settingsTab = 'health';" in bind_shell


def test_theme_is_only_toggled_from_shell_and_persisted_across_contract_versions() -> None:
    app = _text("apps-script/App.html")

    assert "window.localStorage.setItem('bug-resolution-radar:theme'" in app
    assert "window.localStorage.getItem('bug-resolution-radar:theme')" in app
    assert "$('themeToggle').addEventListener('click'" in app
    assert 'id="themeLight"' not in app
    assert 'id="themeDark"' not in app


def test_snapshot_import_has_visible_busy_state_and_prevents_repeated_actions() -> None:
    app = _text("apps-script/App.html")
    views = _text("apps-script/Views.html")
    index = _text("apps-script/Index.html")

    assert 'id="transferOperationStatus"' in app
    assert "setTransferBusy(true, state.transferOperation)" in app
    assert "if (state.transferOperation) return;" in app
    assert "button.disabled = Boolean(active)" in app
    assert "Validando integridad y preparando el traslado" in app
    assert "Publicando el nuevo snapshot" in app
    assert "_include_('Views')" in index
    assert ".transfer-operation-status{" in views
    assert ".transfer-operation-status .transfer-spinner{" in views

    script = (
        "function setTransferBusy(active, options = {}) {"
        + _function_body(app, "setTransferBusy")
        + r"""}
const assert = require('node:assert/strict');
const nodes = Object.fromEntries([
  'transferImportForm', 'validateTransfer', 'commitTransfer', 'cancelTransfer',
  'transferOperationStatus'
].map(id => {
  const classes = new Set(id === 'transferOperationStatus' ? ['hidden'] : []);
  return [id, {
    disabled: false, textContent: '', innerHTML: '',
    classList: {
      toggle(name, active) { if (active) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    }
  }];
}));
const $ = id => nodes[id];
const UI = { escape: value => String(value) };
const status = $('transferOperationStatus');
for (const action of ['validate', 'commit']) {
  setTransferBusy(true, {action, title: 'Procesando traslado'});
  for (const id of ['validateTransfer', 'commitTransfer', 'cancelTransfer']) {
    assert.equal($(id).disabled, true);
  }
  assert.equal(status.classList.contains('hidden'), false);
  assert.equal($('transferImportForm').classList.contains('upload-zone-busy'), true);
  assert.match(status.innerHTML, /transfer-spinner/);
  assert.match(status.innerHTML, /Procesando traslado/);
  setTransferBusy(false, {action});
  for (const id of ['validateTransfer', 'commitTransfer', 'cancelTransfer']) {
    assert.equal($(id).disabled, false);
  }
  assert.equal(status.classList.contains('hidden'), true);
  assert.equal(status.innerHTML, '');
  assert.equal($('transferImportForm').classList.contains('upload-zone-busy'), false);
}
"""
    )
    result = subprocess.run(
        ["node", "-"], input=script, text=True, capture_output=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_makefile_exposes_local_webapp_and_gpc_gate() -> None:
    makefile = _text("Makefile")

    assert "runWebapp: _ensure-source-current _ensure-node" in makefile
    assert 'node scripts/run_webapp_local.mjs --host "$(WEBAPP_HOST)"' in makefile
    assert "$(WEBAPP_ARGS)" in makefile
    assert "ci-gpc: _ensure-backend _ensure-node" in makefile
    assert "tests/test_apps_script_cloud_contract.py" in makefile
    assert "tests/test_gpc_delivery_controls.py" in makefile
    assert "ci: ci-format ci-typecheck ci-coverage ci-quality ci-gpc" in makefile


def test_gpc_workflow_guards_develop_and_master() -> None:
    workflow = _text(".github/workflows/gpc-quality-gate.yml")

    assert "name: GPC Quality Gate" in workflow
    assert workflow.count("- develop") == 2
    assert workflow.count("- master") == 2
    assert "pull_request:" in workflow
    assert "push:" in workflow
    assert "run: make ci-gpc" in workflow
    assert "timeout-minutes: 15" in workflow
    assert "contents: read" in workflow


def test_master_promotion_runs_all_platform_builds_before_merge() -> None:
    for name in ("build-linux.yml", "build-macos.yml", "build-windows.yml"):
        workflow = _text(f".github/workflows/{name}")
        assert "pull_request:" in workflow
        assert "      - master" in workflow
        assert "github.event_name == 'pull_request'" in workflow


def test_documented_wow_has_branch_protection_and_release_evidence() -> None:
    wow = _text("docs/GPC_WOW.md")

    for expected in (
        "feature → develop",
        "develop → master",
        "GPC Quality Gate",
        "Build Binary (Linux)",
        "Build Binary (macOS)",
        "Build Binary (Windows)",
        "Require branches to be up to date",
        "Bloquear pushes directos",
        "setupApplication()",
        "snapshot `.brr` v3",
    ):
        assert expected in wow


def test_pr_template_and_codeowners_cover_critical_gpc_changes() -> None:
    template = _text(".github/pull_request_template.md")
    owners = _text(".github/CODEOWNERS")

    for expected in (
        "make CI",
        "make runWebapp",
        "plan de rollback",
        "develop → master",
        "dataVersion",
    ):
        assert expected in template

    for expected in (
        "/apps-script/",
        "/src/bug_resolution_radar/services/cloud_projection.py",
        "/src/bug_resolution_radar/services/data_transfer.py",
        "/src/bug_resolution_radar/common/security.py",
        "/.github/workflows/",
    ):
        assert expected in owners
