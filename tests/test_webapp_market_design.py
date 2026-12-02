"""Optional Chromium integration tests against the real HTML and the local RPC fixture.

Install playwright and Chromium, or set BRR_CHROMIUM to an existing executable.
No deployment, Google API access or production data is required.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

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
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 1
        chips.get_by_role("button", name="Quitar filtro Vista").click()
        playwright.expect(chips).to_contain_text("Origen: Argentina · Core")
        page.locator('[data-country="España"]').click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        playwright.expect(chips).not_to_contain_text("Origen:")
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 0
        page.locator('[data-country="Argentina"]').click()
        playwright.expect(chips).to_contain_text("Vista: Agregada")
        assert chips.get_by_role("button", name="Quitar filtro Vista").count() == 1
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
        ingest = page.locator('[data-settings-tab="ingest"]')
        playwright.expect(ingest).to_be_visible()
        assert page.locator('[data-route="import"]').count() == 0
        ingest.click()
        playwright.expect(page.locator("#transferImportForm")).to_be_visible()
        page.set_viewport_size({"width": 390, "height": 844})
        playwright.expect(ingest).to_be_hidden()
        playwright.expect(page.locator("#transferImportForm")).to_have_count(0)
        assert "active" in page.locator(
            '[data-settings-tab="health"]'
        ).get_attribute("class")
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
        playwright.expect(page.locator('.issues-table tbody td[data-label="Resumen"]')).to_be_visible()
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
        assert page.locator('[data-settings-tab="ingest"]').is_hidden()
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
        for tab, selector in (("usage", "#admin-adoption-metrics .metric"),
                              ("usage-analysis", "#admin-usage-kpis .metric-card"),
                              ("subscribers", "#admin-subscribers"),
                              ("business", "#admin-business-section")):
            page.locator(f'[data-settings-tab="{tab}"]').click()
            playwright.expect(page.locator(selector).first).to_be_visible()
        page.locator("#admin-business-section").select_option("summary")
        playwright.expect(page.locator("#saveSummaryCharts")).to_be_visible()
        page.locator("#admin-business-section").select_option("storage")
        playwright.expect(page.locator("#folderReference")).to_be_visible()
        for tab in ("usage", "usage-analysis", "subscribers", "business"):
            page.locator(f'[data-settings-tab="{tab}"]').click()
            playwright.expect(page.locator(f'[data-settings-tab="{tab}"]')).to_have_attribute("aria-selected", "true")
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), tab
            page.set_viewport_size({"width": 1366, "height": 900})
        assert not errors, errors
    finally:
        page.close()
