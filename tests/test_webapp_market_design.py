"""Optional Chromium integration tests against the real HTML and the local RPC fixture.

Install playwright and Chromium, or set BRR_CHROMIUM to an existing executable.
No deployment, Google API access or production data is required.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from zipfile import ZipFile

import pytest

ROOT = Path(__file__).resolve().parents[1]
playwright = pytest.importorskip("playwright.sync_api")


@pytest.fixture(scope="module")
def html():
    return subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            'import {renderWebapp} from "./scripts/run_webapp_local.mjs"; process.stdout.write(renderWebapp());',
        ],
        cwd=ROOT,
        text=True,
    )


@pytest.fixture(scope="module")
def browser():
    with playwright.sync_playwright() as runtime:
        executable = (
            os.environ.get("BRR_CHROMIUM")
            or shutil.which("chromium")
            or shutil.which("chromium-browser")
        )
        try:
            instance = runtime.chromium.launch(executable_path=executable, args=["--no-sandbox"])
        except playwright.Error as error:
            pytest.skip(f"Chromium no disponible: {error}")
        try:
            yield instance
        finally:
            instance.close()


def start(browser, html):
    page = browser.new_page(viewport={"width": 1366, "height": 900})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.abort())
    page.set_content(html, wait_until="domcontentloaded")
    page.locator("body.auth-ready").wait_for(timeout=10000)
    page.locator("#routeView:not(.hidden)").wait_for(timeout=10000)
    return page, errors


def test_market_filters_countries_and_responsive_webapp(browser, html):
    page, errors = start(browser, html)
    try:
        assert page.locator("#admin-nav").is_visible()
        assert page.locator(".geography-tab img").count() == 2
        assert (
            page.locator("#scopeFilters").bounding_box()["y"]
            < page.locator("#workspaceCountry").bounding_box()["y"]
        )
        page.locator('[data-country="Argentina"]').click()
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("PYME")
        playwright.expect(page.locator(".filter-chips")).to_contain_text("Contact center: PYME")
        page.locator("[data-open]").click()
        page.get_by_role("button", name="Contact center: PYME").click()
        page.get_by_role("option", name="BEI").click()
        page.get_by_role("button", name="Cerrar panel").click()
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("PYME")
        page.locator("[data-open]").click()
        page.get_by_role("button", name="Contact center: PYME").click()
        page.get_by_role("option", name="BEI").click()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("BEI")
        playwright.expect(page.locator(".filter-chips")).to_contain_text("Contact center: BEI")
        page.locator('[data-panel="trends"]').click()
        playwright.expect(page.locator("#sectionTitle")).to_contain_text("Tendencias")
        playwright.expect(page.locator(".filter-chips")).to_contain_text("Gráfico:")
        assert page.locator("[data-all]").is_hidden()
        for width in (320, 390, 768, 1366):
            page.set_viewport_size({"width": width, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
            page.locator("[data-open]").click()
            rect = page.locator("dialog").bounding_box()
            assert rect and rect["width"] <= width
            page.get_by_role("button", name="Cerrar panel").click()
        page.locator('[data-country="España"]').click()
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("España")
        assert page.locator("#workspaceContactCenterField").is_hidden()
        assert not errors, errors
    finally:
        page.close()


def test_market_viewer_never_displays_administration(browser, html):
    # Replace only the bootstrap fixture's role; server permission checks are
    # independently covered by test_apps_script_cloud_contract.py.
    viewer = html.replace('"role":"admin"', '"role":"viewer"', 1)
    assert viewer != html
    page, errors = start(browser, viewer)
    try:
        assert page.locator("#admin-nav").is_hidden()
        assert page.locator('[data-route="import"]').count() == 0
        assert page.locator('[data-route="reports"]').is_visible()
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.locator(".main-nav button:visible").count() == 5
        page.set_viewport_size({"width": 1366, "height": 900})
        page.locator('[data-country="Argentina"]').click()
        playwright.expect(page.locator(".filter-chips")).to_contain_text("Contact center: PYME")
        page.locator("[data-open]").click()
        assert page.locator("#workspaceSourceField").is_hidden()
        playwright.expect(page.locator("#workspaceScopeModeField .select-trigger")).to_be_disabled()
        assert page.locator("#workspaceContactCenterField").is_visible()
        page.get_by_role("button", name="Cerrar panel").click()
        assert not errors, errors
    finally:
        page.close()


def test_applied_analysis_filters_survive_navigation_and_country_changes(browser, html):
    page, errors = start(browser, html)
    try:
        chips = page.locator(".filter-chips")
        page.locator('[data-panel="insights"]').click()
        playwright.expect(chips).to_contain_text("Lectura: Evolución")
        page.locator("[data-open]").click()
        page.locator("#insightFilterField .select-trigger").click()
        page.get_by_role("option", name="Funcionalidad", exact=True).click()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(chips).to_contain_text("Lectura: Funcionalidad")

        page.locator('[data-panel="trends"]').click()
        playwright.expect(chips).to_contain_text("Gráfico:")
        page.locator("[data-open]").click()
        page.locator("#trendFilterField .select-trigger").click()
        page.get_by_role("option", name="Distribución antigüedad", exact=True).click()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(chips).to_contain_text("Gráfico: Distribución antigüedad")

        page.locator('[data-country="Argentina"]').click()
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("Argentina")
        playwright.expect(chips).to_contain_text("Gráfico: Distribución antigüedad")
        page.locator('[data-panel="insights"]').click()
        playwright.expect(chips).to_contain_text("Lectura: Funcionalidad")
        page.locator('[data-country="España"]').click()
        playwright.expect(chips).to_contain_text("Lectura: Funcionalidad")
        page.locator("[data-open]").click()
        page.get_by_role("button", name="Restaurar filtros iniciales").click()
        playwright.expect(chips).to_contain_text("Lectura: Evolución")

        page.locator('[data-panel="trends"]').click()
        playwright.expect(chips).to_contain_text("Gráfico: Distribución antigüedad")
        page.locator("[data-open]").click()
        page.get_by_role("button", name="Restaurar filtros iniciales").click()
        playwright.expect(chips).to_contain_text("Gráfico: Evolución")
        assert not errors, errors
    finally:
        page.close()


def test_aggregate_filter_excludes_origin_and_changes_only_on_apply(browser, html):
    page, errors = start(browser, html)
    try:
        chips = page.locator(".filter-chips")
        # Spain has a single-source aggregate, not a selectable individual snapshot.
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")
        page.locator('[data-country="Argentina"]').click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        page.locator("[data-open]").click()
        origin = page.locator("#workspaceSourceField .select-trigger")
        mode = page.locator("#workspaceScopeModeField .select-trigger")
        playwright.expect(origin).to_be_disabled()
        playwright.expect(origin).to_have_text("No aplica")
        mode.click()
        page.get_by_role("option", name="Por origen", exact=True).click()
        playwright.expect(origin).to_be_enabled()
        origin.click()
        assert page.get_by_role("option", name="Argentina · Agregado", exact=True).count() == 0
        page.get_by_role("option", name="Argentina · Core", exact=True).click()
        page.get_by_role("button", name="Cerrar panel").click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")

        page.locator("[data-open]").click()
        playwright.expect(origin).to_be_disabled()
        mode.click()
        page.get_by_role("option", name="Por origen", exact=True).click()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(chips).to_contain_text("Origen: Argentina · Core")
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("Argentina · Core")
        page.locator('[data-panel="issues"]').click()
        playwright.expect(chips).to_contain_text("Origen: Argentina · Core")
        page.locator("[data-open]").click()
        mode.click()
        page.get_by_role("option", name="Agregada", exact=True).click()
        playwright.expect(origin).to_be_disabled()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("Argentina · Agregado")
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 0
        page.locator("[data-open]").click()
        mode.click()
        page.get_by_role("option", name="Por origen", exact=True).click()
        page.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(chips).to_contain_text("Origen: Argentina · Core")
        chips.get_by_role("button", name="Quitar filtro Vista").click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")
        page.locator('[data-country="España"]').click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 0
        page.locator('[data-country="Argentina"]').click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 0
        assert not errors, errors
    finally:
        page.close()


def test_compact_navigation_tables_and_admin_ingest(browser, html):
    # Exercise all four overview cards, not just the fixture's empty state.
    card = '{"kicker":"Riesgo","metric":"12","title":"Alta criticidad","detail":"Priorizar el desbloqueo de incidencias","tone":"risk"}'
    populated = html.replace('"focusCards":[]', '"focusCards":[' + ",".join([card] * 4) + "]")
    assert populated != html
    page, errors = start(browser, populated)
    try:
        page.locator("#admin-nav").click()
        assert page.locator('[data-settings-tab="ingest"]').count() == 0
        page.locator('[data-settings-tab="business"]').click()
        catalogs = page.locator("#admin-business-section")
        playwright.expect(catalogs.locator('option[value="ingest"]')).to_have_count(1)
        assert page.locator('[data-route="import"]').count() == 0
        catalogs.select_option("ingest")
        playwright.expect(page.locator("#transferImportForm")).to_be_visible()
        page.set_viewport_size({"width": 390, "height": 844})
        playwright.expect(catalogs.locator('option[value="ingest"]')).to_have_count(0)
        playwright.expect(page.locator("#transferImportForm")).to_have_count(0)
        playwright.expect(catalogs).to_have_value("storage")
        assert "active" in page.locator('[data-settings-tab="business"]').get_attribute("class")
        playwright.expect(page.locator("#admin-nav")).to_be_visible()
        assert page.locator(".main-nav button:visible").count() == 6
        for panel in ("issues", "kanban", "notes"):
            assert page.locator(f'[data-panel="{panel}"]').is_hidden()
        assert page.locator("#workspaceCountry").is_hidden()
        page.locator('[data-panel="overview"]').click()
        playwright.expect(page.locator('.matrix-table td[data-label="High"]')).to_be_visible()
        playwright.expect(page.locator(".focus-card")).to_have_count(4)
        for width in (320, 390, 430, 768):
            page.set_viewport_size({"width": width, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
            assert page.locator(".main-nav").evaluate(
                "el => el.scrollWidth <= el.clientWidth + 1"
            ), width
            assert page.locator(".matrix-shell").evaluate(
                "el => el.scrollWidth <= el.clientWidth + 1"
            ), width
            assert (
                page.locator(".focus-card-grid").evaluate(
                    'el => getComputedStyle(el).gridTemplateColumns.split(" ").length'
                )
                == 1
            )
            assert page.locator(".plotly-chart").evaluate_all(
                "els => els.every(el => el.getBoundingClientRect().right <= innerWidth)"
            ), width
        page.set_viewport_size({"width": 1366, "height": 900})
        assert (
            page.locator(".focus-card-grid").evaluate(
                'el => getComputedStyle(el).gridTemplateColumns.split(" ").length'
            )
            == 4
        )
        assert (
            page.locator(".overview-summary-grid").evaluate(
                'el => getComputedStyle(el).gridTemplateColumns.split(" ").length'
            )
            == 3
        )
        page.locator('[data-panel="issues"]').click()
        page.locator("#issuesTable").click()
        playwright.expect(
            page.locator('.issues-table tbody td[data-label="Resumen"]')
        ).to_be_visible()
        page.set_viewport_size({"width": 390, "height": 844})
        playwright.expect(page.locator("#sectionTitle")).to_contain_text("Resumen")
        assert page.locator('[data-panel="issues"]').is_hidden()
        page.set_viewport_size({"width": 1366, "height": 900})
        playwright.expect(page.locator('[data-panel="issues"]')).to_be_visible()
        playwright.expect(page.locator("#admin-nav")).to_be_visible()
        assert not errors, errors
    finally:
        page.close()


def test_mobile_landscape_keeps_ingest_unavailable(browser, html):
    context = browser.new_context(
        viewport={"width": 844, "height": 390}, has_touch=True, is_mobile=True
    )
    page = context.new_page()
    try:
        page.route("**/*", lambda route: route.abort())
        page.set_content(html, wait_until="domcontentloaded")
        page.locator("body.auth-ready").wait_for(timeout=10000)
        playwright.expect(page.locator("#admin-nav")).to_be_visible()
        assert page.locator(".main-nav button:visible").count() == 6
        page.locator("#admin-nav").click()
        playwright.expect(page.locator('[data-settings-tab="health"]')).to_be_visible()
        assert page.locator('[data-settings-tab="ingest"]').count() == 0
        page.locator('[data-settings-tab="business"]').click()
        playwright.expect(
            page.locator('#admin-business-section option[value="ingest"]')
        ).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    finally:
        context.close()


def test_transversal_admin_sections(browser, html):
    page, errors = start(browser, html)
    try:
        page.locator("#admin-nav").click()
        playwright.expect(page.locator('[data-settings-tab="health"]')).to_be_visible()
        assert page.locator("#workspaceCountry").is_hidden()
        assert page.locator("#scopeFilters").is_hidden()
        for tab, selector in (
            ("usage", "#admin-adoption-metrics .metric"),
            ("usage-analysis", "#admin-usage-kpis .metric-card"),
            ("subscribers", "#admin-subscribers"),
            ("business", "#admin-business-section"),
        ):
            page.locator(f'[data-settings-tab="{tab}"]').click()
            playwright.expect(page.locator(selector).first).to_be_visible()
        page.locator("#admin-business-section").select_option("summary")
        playwright.expect(page.locator("#saveSummaryCharts")).to_be_visible()
        page.locator("#admin-business-section").select_option("storage")
        playwright.expect(page.locator("#folderReference")).to_be_visible()
        for tab in ("usage", "usage-analysis", "subscribers", "business"):
            page.locator(f'[data-settings-tab="{tab}"]').click()
            playwright.expect(page.locator(f'[data-settings-tab="{tab}"]')).to_have_attribute(
                "aria-selected", "true"
            )
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), tab
            page.set_viewport_size({"width": 1366, "height": 900})
        assert not errors, errors
    finally:
        page.close()


def test_logs_history_filters_and_diagnostic_export(browser, html):
    audit = [
        {
            "createdAt": f"2026-07-{day:02d}T12:00:00Z",
            "mode": "test" if day == 23 else "send",
            "status": "sent",
            "recipientCount": 2,
            "subject": f"Informe de prueba {day:02d}",
            "bodyText": f"Detalle de prueba {day:02d} " + "x" * 400,
            "slidesUrl": "https://docs.google.com/presentation/d/local/edit",
            "scopeKey": "espana::jira:espana:core",
            "recipients": ["reader@example.test"],
        }
        for day in range(1, 24)
    ]
    populated = html.replace("audit: []", "audit: " + json.dumps(audit), 1)
    assert populated != html
    page, errors = start(browser, populated)
    try:
        page.locator("#admin-nav").click()
        health = page.locator('[data-settings-tab="health"]')
        playwright.expect(health).to_have_text("Panel de control")
        tabs = page.locator(".admin-tabs button").all_text_contents()
        assert tabs.index("Logs") == tabs.index("Configuración de negocio") + 1
        page.locator('[data-settings-tab="subscribers"]').click()
        playwright.expect(page.locator("#admin-subscribers")).to_be_visible()
        assert page.get_by_role("heading", name="Histórico de envíos").count() == 0
        page.locator('[data-settings-tab="usage-analysis"]').click()
        playwright.expect(page.locator("#admin-usage-kpis .metric-card").first).to_be_visible()
        assert page.locator("#downloadAnalytics").count() == 0

        page.locator('[data-settings-tab="logs"]').click()
        selector = page.locator("#admin-log-section")
        playwright.expect(selector).to_have_value("history")
        history = page.locator("#admin-log-history")
        playwright.expect(history.locator("details")).to_have_count(20)
        metrics = page.locator("#admin-log-metrics .metric strong")
        playwright.expect(metrics.first).to_have_text("23")
        page.locator("#admin-log-pagination").get_by_role("button", name="Siguiente").click()
        playwright.expect(history.locator("details")).to_have_count(3)
        page.locator("#admin-log-pagination").get_by_role("button", name="Anterior").click()
        playwright.expect(history.locator("details")).to_have_count(20)

        page.locator("#admin-log-filters [data-open]").click()
        dialog = page.locator("#admin-log-filters-dialog")
        dialog.get_by_label("Buscar", exact=True).fill("Informe de prueba 23")
        dialog.get_by_label("Desde", exact=True).fill("2026-07-20")
        dialog.get_by_label("Hasta", exact=True).fill("2026-07-23")
        dialog.get_by_role("button", name="Aplicar filtros").click()
        playwright.expect(history.locator("details")).to_have_count(1)
        history.locator("summary").click()
        playwright.expect(history.locator(".audit-body")).to_contain_text("Detalle de prueba 23")
        playwright.expect(history.get_by_role("link", name="Abrir presentación")).to_be_visible()
        with page.expect_download() as downloaded:
            page.locator("#admin-log-export").click()
        workbook = downloaded.value
        assert workbook.suggested_filename.endswith("Histórico de envíos.xlsx")
        with ZipFile(workbook.path()) as archive:
            sheet = archive.read("xl/worksheets/sheet1.xml").decode()
        assert "Informe de prueba 23" in sheet
        assert "Informe de prueba 22" not in sheet
        for width in (320, 390, 768, 1366):
            page.set_viewport_size({"width": width, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width

        selector.select_option("telemetry")
        playwright.expect(page.locator("#downloadAnalytics")).to_be_visible()
        assert page.locator("#admin-log-history").count() == 0
        assert page.locator("#admin-log-filters").count() == 0
        playwright.expect(page.locator("[data-admin-log=telemetry] .metric-card")).to_have_count(4)
        page.locator("#analyticsDays").select_option("7")
        playwright.expect(page.locator("#analyticsDays")).to_have_value("7")
        with page.expect_download() as downloaded:
            page.locator("#downloadAnalytics").click()
        diagnostic = downloaded.value
        assert diagnostic.suggested_filename.endswith(".json")
        report = json.loads(diagnostic.path().read_text(encoding="utf-8"))
        assert report["export"]["captureMode"] == "export"
        assert report["filters"]["days"] == 7
        assert report["schemaVersion"] == "2.2"
        assert "integrity" in report
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#themeToggle").click()
        playwright.expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        playwright.expect(page.locator("#admin-log-section")).to_have_value("telemetry")
        page.locator("#admin-log-section").select_option("history")
        playwright.expect(history.locator("details")).to_have_count(1)
        assert not errors, errors
    finally:
        page.close()


def test_browser_geography_theme_button_and_month_bands(browser, html):
    populated = html.replace(
        'dailyTrend: [{ date: "2026-07-28", users: 1, sessions: 1, events: 1, errors: 0 }]',
        'dailyTrend: [{ date: "2026-07-30", users: 2 }, '
        '{ date: "2026-07-31", users: 3 }, { date: "2026-08-01", users: 4 }]',
    )
    assert populated != html
    context = browser.new_context(locale="es-AR", timezone_id="Europe/Madrid")
    page = context.new_page()
    try:
        page.route("**/*", lambda route: route.abort())
        page.set_content(populated, wait_until="domcontentloaded")
        page.locator("body.auth-ready").wait_for(timeout=10000)
        playwright.expect(page.locator('[data-country="Argentina"]')).to_have_attribute(
            "aria-pressed", "true"
        )
        playwright.expect(page.locator("#scopeDescription")).to_contain_text("Argentina · Agregado")
        button = page.locator("#themeToggle")
        playwright.expect(button).to_have_text("")
        playwright.expect(button).to_have_attribute("aria-label", "Cambiar a tema oscuro")
        page.locator("#admin-nav").click()
        page.locator('[data-settings-tab="usage"]').click()
        bars = page.locator("#admin-adoption-chart .activity-bars i")
        playwright.expect(bars).to_have_count(3)

        def colors():
            return bars.evaluate_all(
                "nodes => nodes.map(node => getComputedStyle(node).backgroundColor)"
            )

        light = colors()
        assert light[0] == light[1] != light[2]
        button.click()
        playwright.expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        playwright.expect(button).to_have_attribute("aria-label", "Cambiar a tema claro")
        playwright.expect(button).to_have_text("")
        dark = colors()
        assert dark[0] == dark[1] != dark[2]
    finally:
        context.close()


def test_subscription_catalog_preserves_unavailable_scope(browser, html):
    catalog = [{"scopeKey": "argentina::historico", "label": "Argentina", "reportAvailable": False}]
    recipients = [
        {
            "recipientUid": "historical::test@bbva.com",
            "scopeKey": "argentina::historico",
            "scopeLabel": "Argentina",
            "email": "test@bbva.com",
            "active": True,
        }
    ]
    populated = html.replace(
        "recipients: [],\n      audit: []",
        f"scopeCatalog: {json.dumps(catalog)}, recipients: {json.dumps(recipients)}, audit: []",
        1,
    )
    assert populated != html
    page, errors = start(browser, populated)
    try:
        page.locator("#admin-nav").click()
        page.locator('[data-settings-tab="subscribers"]').click()
        row = page.locator("#admin-subscribers tbody tr").filter(has_text="Argentina")
        playwright.expect(row).to_contain_text("Sin informe activo")
        playwright.expect(row.get_by_role("button", name="Editar")).to_be_disabled()
        assert (
            page.locator('#subscriber-filter-scope option[value="argentina::historico"]').count()
            == 1
        )
        assert (
            page.locator('#newsletter-test-report option[value="argentina::historico"]').count()
            == 0
        )
        assert not errors, errors
    finally:
        page.close()
