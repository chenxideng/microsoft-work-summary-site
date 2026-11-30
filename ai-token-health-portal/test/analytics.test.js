import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDemo, demoApps } from '../demo.js';
import { buildDashboard, parseFilters, statusFor, validateRows, answerQuestion } from '../analytics.js';

const now = new Date('2026-11-09T01:00:00Z');
const rows = generateDemo(now);
const dashboard = (data = rows, filters = { days: 30 }) => buildDashboard(data, filters, { now });
const total = (data, field) => data.reduce((v, r) => v + r[field], 0);

test('synthetic demo is deterministic, bounded and never includes future usage', () => {
  assert.deepEqual(generateDemo(now), rows);
  assert.equal(rows.length, 90 * demoApps.length);
  assert.ok(rows.every(r => r.date <= '2026-11-09'));
  validateRows(rows);
});
test('MTD totals use the calendar month, cached tokens are not added twice', () => {
  const d = dashboard();
  const month = rows.filter(r => r.date >= '2026-11-01');
  assert.equal(d.overview.monthTokens, total(month, 'inputTokens') + total(month, 'outputTokens'));
  assert.ok(Math.abs(d.overview.monthCostHKD - total(month, 'costUSD') * 7.8) < 0.001);
  assert.equal(d.pricing.costType, 'estimated');
});
test('illustrative cost is calculated from input, cached input and output rate', () => {
  for (const r of rows) {
    const expected = ((r.inputTokens - r.cachedTokens) * r.inputRate + r.cachedTokens * r.cacheRate + r.outputTokens * r.outputRate) / 1e6;
    assert.equal(r.costUSD, expected);
  }
});
test('MoM is explicitly a daily-rate comparison using complete months', () => {
  const month = rows.filter(r => r.date >= '2026-11-01');
  const previous = rows.filter(r => r.date >= '2026-10-01' && r.date < '2026-11-01');
  const expected = ((total(month, 'inputTokens') + total(month, 'outputTokens')) / 9 / ((total(previous, 'inputTokens') + total(previous, 'outputTokens')) / 31) - 1) * 100;
  assert.equal(dashboard().overview.dailyRateGrowthPercent, expected);
  assert.equal(dashboard(rows.filter(r => r.date !== '2026-10-02')).overview.dailyRateGrowthPercent, null);
});
test('all six filters scope totals, app details and recommendations together', () => {
  const picked = rows.find(r => r.id === 'marketing');
  for (const key of ['subscription', 'application', 'department', 'model', 'customer', 'environment']) {
    const value = key === 'application' ? picked.name : picked[key];
    const matching = rows.filter(r => (key === 'application' ? r.name : r[key]) === value);
    const actual = dashboard(rows, { days: 30, [key]: value });
    assert.equal(actual.overview.monthTokens, dashboard(matching).overview.monthTokens);
    assert.deepEqual(actual.recommendations.map(r => r.id), dashboard(matching).recommendations.map(r => r.id));
  }
});
test('unknown and combined filters produce an honest empty state', () => {
  const d = dashboard(rows, { days: 30, application: 'Marketing Agent', department: 'Finance' });
  assert.equal(d.apps.length, 0);
  assert.equal(d.overview.healthScore, null);
  assert.equal(d.overview.dailyRateGrowthPercent, null);
  assert.equal(d.recommendations.length, 0);
  assert.ok(d.trend.every(day => day.tokens === null));
});
test('health weights and exact status boundaries are enforced', () => {
  assert.equal(statusFor(80), 'healthy');
  assert.equal(statusFor(79), 'watch');
  assert.equal(statusFor(65), 'watch');
  assert.equal(statusFor(64), 'action');
  assert.equal(statusFor(null), 'unknown');
  const d = dashboard();
  for (const app of d.apps) {
    assert.equal(app.health.coverage, 100);
    const expected = Math.round(app.health.components.reduce((v, c) => v + c.score * c.weight, 0));
    assert.equal(app.health.score, expected);
    assert.ok(expected >= 0 && expected <= 100);
  }
  const tokens = d.apps.reduce((v, a) => v + a.tokens, 0);
  assert.equal(d.overview.healthScore, Math.round(d.apps.reduce((v, a) => v + a.health.score * a.tokens, 0) / tokens));
});
test('missing latency or governance does not become a healthy score', () => {
  const incomplete = rows.map(r => ({ ...r, meanDailyP95Ms: null, hasBusinessOutcome: null }));
  const d = dashboard(incomplete);
  assert.equal(d.overview.healthScore, null);
  assert.ok(d.apps.every(a => a.health.score === null && a.health.coverage < 100));
  assert.equal(d.healthComponents.find(c => c.key === 'reliability').score, null);
});
test('period controls set exact inclusive trend lengths and preserve MTD metrics', () => {
  for (const days of [7, 30, 60]) {
    const d = dashboard(rows, { days });
    assert.equal(d.trend.length, days);
    assert.equal(d.trend.at(-1).date, '2026-11-09');
    assert.equal(d.overview.monthTokens, dashboard().overview.monthTokens);
  }
});
test('missing daily telemetry is a gap rather than invented zero consumption', () => {
  const d = dashboard(rows.filter(r => r.date !== '2026-11-02'));
  assert.equal(d.trend.find(day => day.date === '2026-11-02').tokens, null);
  assert.equal(d.quality.availableDays, 29);
  assert.equal(d.overview.monthComplete, false);
});
test('savings are sequential MTD scenarios and cannot exceed application spend', () => {
  const d = dashboard();
  for (const app of d.apps) {
    const savings = app.opportunities.reduce((v, r) => v + r.savingsHKD, 0);
    assert.ok(savings <= app.monthCostHKD);
    assert.ok(app.opportunities.every(r => r.confidence === 'scenario' && r.requiresValidation));
  }
  assert.equal(d.overview.potentialSavingsHKD, d.recommendations.reduce((v, r) => v + r.savingsHKD, 0));
});
test('invalid data and filters fail explicitly', () => {
  for (const invalid of [
    { ...rows[0], cachedTokens: rows[0].inputTokens + 1 },
    { ...rows[0], costUSD: NaN },
    { ...rows[0], errors: -1 },
    { ...rows[0], date: '2026-02-30' },
    { ...rows[0], name: '' },
    { ...rows[0], requests: 0 }
  ]) assert.throws(() => validateRows([invalid]));
  assert.throws(() => parseFilters({ days: '14' }));
  assert.throws(() => parseFilters({ application: ['A', 'B'] }));
  assert.throws(() => parseFilters({ tenant: 'another-tenant' }));
  assert.throws(() => buildDashboard(rows, { days: 30 }, { now, fx: -1 }));
});
test('assistant uses specific app evidence and discloses unproven causes', () => {
  const d = dashboard();
  const answer = answerQuestion(d, 'What caused the Marketing Agent cost spike?');
  const app = d.apps.find(a => a.id === 'marketing');
  const week = app.trend.slice(-14);
  const growth = (week.slice(7).reduce((v, r) => v + r.tokens, 0) / week.slice(0, 7).reduce((v, r) => v + r.tokens, 0) - 1) * 100;
  assert.ok(answer.answer.includes(`${growth.toFixed(1)}%`));
  assert.match(answer.answer, /not proven causes/);
  assert.equal(answer.engine, 'deterministic-analytics');
  assert.equal(answer.evidence.find(e => e.label === 'Application').value, 'Marketing Agent');
});
test('assistant rejects seven-day or gapped week comparison without guessing', () => {
  assert.match(answerQuestion(dashboard(rows, { days: 7 }), 'Why did usage increase?').answer, /Two complete/);
  const d = dashboard(rows.filter(r => r.date !== '2026-11-02'));
  assert.match(answerQuestion(d, 'Why did usage increase?').answer, /Two complete/);
});
test('assistant provides bilingual evidence and no-data response', () => {
  assert.match(answerQuestion(dashboard(), '哪些工作負載可以評估較小模型？', 'zh').answer, /先比較任務品質/);
  assert.match(answerQuestion(dashboard([], { days: 30 }), 'cost').answer, /No data/);
});
