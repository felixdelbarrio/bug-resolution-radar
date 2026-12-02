from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SETTINGS = ROOT / "frontend" / "src" / "pages" / "SettingsPage.tsx"


def test_desktop_business_catalogs_and_logs_reuse_existing_forms() -> None:
    source = SETTINGS.read_text(encoding="utf-8")
    catalogs = source.split("const businessCatalogs = [", 1)[1].split("] as const;", 1)[0]
    sections = source.split("const settingsTabs = [", 1)[1].split("] as const;", 1)[0]
    for key in (
        "preferences",
        "jira",
        "helix",
        "rollups",
        "taxonomies",
        "contact-center-pyme",
        "ingest",
        "storage",
        "summary",
        "cache",
    ):
        assert f'id: "{key}"' in catalogs
        assert f'activeTab === "{key}"' in source
        assert f'id: "{key}"' not in sections
    assert sections.index('id: "business"') < sections.index('id: "logs"')
    assert 'id: "cache"' not in sections
    assert 'id: "telemetry"' not in sections
    assert 'id="admin-business-section"' in source
    assert 'id="admin-log-section"' in source
    assert '<option value="telemetry">Telemetría</option>' in source
    assert "Ambiente de trabajo" not in source
    assert 'setValue("THEME"' not in source
    assert "<IngestPage />" in source
    assert "<FunctionalityTaxonomiesPage />" in source
    assert "<ContactCenterPymePage countries={countries} />" in source
    assert 'catalog.id !== "ingest" || !compact' in source
    assert 'enabled: activeTab === "telemetry"' in source
    assert '"/api/telemetry/summary"' in source
    assert '"/api/telemetry/export/save"' in source
    assert "await flushTelemetry();" in source


def test_local_telemetry_export_has_neutral_filename() -> None:
    source = (ROOT / "src" / "bug_resolution_radar" / "api" / "app.py").read_text(
        encoding="utf-8"
    )
    assert 'filename = f"radar_telemetria_{datetime.now().strftime(' in source
