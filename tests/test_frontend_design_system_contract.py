from __future__ import annotations

import re
import subprocess
from pathlib import Path

from bug_resolution_radar.theme.design_tokens import (
    BBVA_BLACK,
    BBVA_BLUE_LIGHT,
    BBVA_CONTENT_MAX_PX,
    BBVA_ELECTRIC,
    BBVA_GREY_200,
    BBVA_GREY_300,
    BBVA_GREY_400,
    BBVA_GREY_500,
    BBVA_GREY_600,
    BBVA_GREY_700,
    BBVA_GREY_800,
    BBVA_GREY_900,
    BBVA_GRID_BASE_PX,
    BBVA_GRID_GUTTER_PX,
    BBVA_GRID_MARGIN_PX,
    BBVA_MIDNIGHT,
    BBVA_RADIUS_INNER_PX,
    BBVA_RADIUS_OUTER_PX,
    BBVA_ROYAL,
    BBVA_ROYAL_DARK,
    BBVA_SERENE,
    BBVA_SERENE_DARK,
    BBVA_WHITE,
)

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend" / "src"


def _frontend_file(relative_path: str) -> str:
    return (FRONTEND / relative_path).read_text(encoding="utf-8")


def _type_block(source: str, type_name: str) -> str:
    start = source.index(f"export type {type_name}")
    next_type = source.find("\nexport type ", start + 1)
    return source[start:] if next_type == -1 else source[start:next_type]


def _contrast_ratio(first: str, second: str) -> float:
    def luminance(value: str) -> float:
        channels = [int(value[index : index + 2], 16) / 255 for index in (1, 3, 5)]
        linear = [
            channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4
            for channel in channels
        ]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]

    lighter, darker = sorted((luminance(first), luminance(second)), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def test_bbva_experience_palette_and_layout_are_canonical() -> None:
    palette = {
        "midnight": BBVA_MIDNIGHT,
        "electric": BBVA_ELECTRIC,
        "royalDark": BBVA_ROYAL_DARK,
        "royal": BBVA_ROYAL,
        "sereneDark": BBVA_SERENE_DARK,
        "serene": BBVA_SERENE,
        "blueLight": BBVA_BLUE_LIGHT,
        "black": BBVA_BLACK,
        "grey900": BBVA_GREY_900,
        "grey800": BBVA_GREY_800,
        "grey700": BBVA_GREY_700,
        "grey600": BBVA_GREY_600,
        "grey500": BBVA_GREY_500,
        "grey400": BBVA_GREY_400,
        "grey300": BBVA_GREY_300,
        "grey200": BBVA_GREY_200,
        "white": BBVA_WHITE,
    }
    assert palette == {
        "midnight": "#070E46",
        "electric": "#001391",
        "royalDark": "#2165CA",
        "royal": "#0C6DFF",
        "sereneDark": "#53A9EF",
        "serene": "#85C8FF",
        "blueLight": "#D6E9F8",
        "black": "#000519",
        "grey900": "#11192D",
        "grey800": "#222C42",
        "grey700": "#334056",
        "grey600": "#46536D",
        "grey500": "#ADB8C2",
        "grey400": "#CAD1D8",
        "grey300": "#E2E6EA",
        "grey200": "#F7F8F8",
        "white": "#FFFFFF",
    }
    assert (
        BBVA_GRID_BASE_PX,
        BBVA_GRID_MARGIN_PX,
        BBVA_GRID_GUTTER_PX,
        BBVA_CONTENT_MAX_PX,
    ) == (8, 24, 24, 1296)
    assert (BBVA_RADIUS_OUTER_PX, BBVA_RADIUS_INNER_PX) == (16, 8)


def test_market_design_is_shared_and_generated_without_drift() -> None:
    styles = _frontend_file("styles/design-system.css")
    web = ROOT / "apps-script"
    assert (web / "DesignSystem.html").read_text() == "<style>\n" + styles + "</style>\n"
    for name in ("MarketAssets", "RadarFilters"):
        local_name = name[0].lower() + name[1:]
        assert (web / f"{name}.html").read_text() == "<script>\n" + _frontend_file(
            f"lib/{local_name}.js"
        ) + "</script>\n"
    result = subprocess.run(
        ["node", "scripts/sync_market_design.mjs", "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert "designTokens" not in _frontend_file("lib/api.ts")
    assert "--bbva-" not in styles
    assert "--bbva-" not in _frontend_file("styles/app.css")


def test_desktop_css_uses_market_pulse_typography_grid_and_radius_contract() -> None:
    styles = _frontend_file("styles/design-system.css")
    light, dark = styles.split(':root[data-theme="dark"]', 1)
    assert "--color-primary-bg-main:#001391;" in light
    assert "--color-primary-bg-action-pressed:#070e46;" in light
    assert "--content-width:1360px;" in light
    assert "--radius-container:16px;" in light
    assert "--radius-component:8px;" in light
    assert "--font-body:'BBVA Benton Sans'" in light
    assert "--font-heading:'Tiempos Headline'" in light
    assert "--color-primary-bg-alternative:#11192d;" in dark
    assert "--color-primary-text-main:#f7f8f8;" in dark
    assert _contrast_ratio("#f7f8f8", "#11192d") >= 7
    assert _contrast_ratio("#cad1d8", "#11192d") >= 4.5
    shell = _frontend_file("components/AppShell.tsx")
    assert shell.index("<DashboardFilters") < shell.index('className="geography-tabs"')
    for selector in (
        ".topbar",
        ".main-nav",
        ".geography-tab",
        ".section-head",
        ".radar-filters",
        ".footer",
    ):
        assert selector in styles
    assert 'className="main-nav"' in shell
    assert 'id="admin-nav"' in shell
    assert 'className="footer"' in shell


def test_semantic_color_fallbacks_reference_central_css_tokens() -> None:
    source = _frontend_file("lib/semanticColors.ts")

    assert not re.search(r"#[0-9a-fA-F]{3,8}\b", source)
    assert '"var(--signal-status-intake)"' in source
    assert '"var(--signal-priority-highest)"' in source
    assert '"var(--signal-neutral)"' in source
    assert "color-mix(in srgb" in source
    assert "configureSemanticColors" not in source


def test_desktop_data_transfer_is_export_only_and_uses_v2_contract() -> None:
    ingest = _frontend_file("pages/IngestPage.tsx")
    panel = _frontend_file("components/DataTransferPanel.tsx")
    api = _frontend_file("lib/api.ts")
    styles = _frontend_file("styles/app.css")
    export_contract = _type_block(api, "DataTransferExportPayload")

    for retired_token in (
        '| "import"',
        '"Importar"',
        "onDataImported",
        "DataTransferImportPayload",
        "DataTransferValidationPayload",
        "DataTransferPackagesPayload",
        "/api/data-transfer/import",
        "/api/data-transfer/validate",
        "/api/data-transfer/packages",
    ):
        assert retired_token not in ingest
        assert retired_token not in panel
        assert retired_token not in api

    for retired_selector in (
        ".transfer-file-picker",
        ".transfer-import",
        ".transfer-validation",
        ".transfer-merge",
        ".transfer-operation-import",
    ):
        assert retired_selector not in styles

    assert 'type IngestTab = Connector | "export";' in ingest
    assert "<DataTransferPanel" in ingest
    assert "Incluye la proyección inmutable de la vista activa" in panel
    assert "presentación exacta" in panel
    assert "artefactos incluidos" in panel
    for field in (
        "scopeKey",
        "scopeLabel",
        "country",
        "scopeMode",
        "sourceIds",
        "dataVersion",
        "referenceDate",
        "immutable: true",
        "semanticContract",
        "projectionSha256",
        "reportSha256",
        "reportSlideCount",
    ):
        assert field in export_contract
