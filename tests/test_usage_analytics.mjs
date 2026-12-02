import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const source = readFileSync(fileURLToPath(new URL('../apps-script/58_Administration.gs', import.meta.url)), 'utf8');
const core = readFileSync(fileURLToPath(new URL('../apps-script/99_Core.gs', import.meta.url)), 'utf8');
const run = (script, extra = {}) => vm.runInNewContext(core + '\n' + source + '\n' + script, {
  Utilities: { formatDate: value => value.toISOString().slice(0, 10) },
  ...extra
});

test('usage counts unique users and user-bound sessions, with rolling 30-day adoption', () => {
  const actual = run(`
    const now = new Date('2026-12-02T12:00:00Z');
    const rows = [
      [new Date('2026-11-02T11:00:00Z'), 'a@example.com', 'old', 'VIEW', 'overview', 'navigation', '', 'UNKNOWN'],
      [new Date('2026-12-02T09:00:00Z'), 'a@example.com', 's1', 'VIEW', 'overview', 'navigation', '', 'DESKTOP'],
      [new Date('2026-12-02T09:05:00Z'), 'a@example.com', 's1', 'ACTION', 'overview', 'filter', '', 'DESKTOP'],
      [new Date('2026-12-02T10:00:00Z'), 'b@example.com', 's1', 'ERROR', 'settings', 'error', '', 'MOBILE']
    ];
    JSON.stringify(_buildRadarUsageAnalytics_(rows, 'UTC', now, {rowsAnalyzed:4}));
  `);
  const usage = JSON.parse(actual);
  assert.equal(usage.kpis.usersToday, 2);
  assert.equal(usage.kpis.sessionsToday, 2);
  assert.equal(usage.kpis.eventsToday, 3);
  assert.equal(usage.kpis.errorsMonth, 1);
  assert.equal(usage.adoptionUsers.find(row => row.email === 'a@example.com').recentSessions, 1);
  assert.equal(usage.adoptionUsers.find(row => row.email === 'a@example.com').sessions, 2);
  assert.equal(usage.dailyTrend.length, 14);
  assert.equal(usage.adoptionTrend.length, 30);
  assert.equal(usage.topViews[0].key, 'overview');
  assert.equal(usage.tracking.rowsAnalyzed, 4);
});

test('empty telemetry produces no artificial users or activity', () => {
  const usage = JSON.parse(run(`JSON.stringify(_buildRadarUsageAnalytics_([], 'UTC', new Date('2026-12-02T12:00:00Z'), {rowsAnalyzed:0}));`));
  assert.equal(usage.kpis.usersToday, 0);
  assert.equal(usage.kpis.sessionsYear, 0);
  assert.equal(usage.adoptionUsers.length, 0);
  assert.equal(usage.topViews.length, 0);
  assert.ok(usage.dailyTrend.every(day => day.events === 0));
});
