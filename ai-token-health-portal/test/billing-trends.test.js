import test from 'node:test';
import assert from 'node:assert/strict';
import { billingSeries } from '../src/billing-trends.js';

const period = { from: '2026-11-01T00:00:00Z', days: 7 };
const row = (date, overrides = {}) => ({ date, meter: 'Input 1K Tokens', quantity: 1, unit: '1K',
  tokenQuantity: 1000, cost: 2, currency: 'HKD', ...overrides });

test('billing charts aggregate signed same-day records and leave missing UTC dates null in order', () => {
  const [series] = billingSeries([row('2026-11-05'), row('2026-11-02'),
    row('2026-11-02', { quantity: -3, tokenQuantity: -3000, cost: -6 })], period);
  assert.equal(series.hasTokens, true);
  assert.deepEqual(series.points.map(point => point.date),
    ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07']);
  assert.deepEqual(series.points[1], { date: '2026-11-02', quantity: -2, tokenQuantity: -2000, cost: -4 });
  assert.equal(series.points[0].cost, null);
  assert.equal(series.points[2].tokenQuantity, null);
  assert.equal(series.points[4].quantity, 1);
});

test('billing charts never combine different meters, raw units or native currencies', () => {
  const series = billingSeries([row('2026-11-02'), row('2026-11-02', { currency: 'USD' }),
    row('2026-11-02', { unit: 'other-unit' }), row('2026-11-02', { meter: 'Cached Input 1K Tokens' }),
    row('2026-11-02', { meter: 'Transactions', unit: 'Calls', tokenQuantity: null, quantity: 0, cost: 0 })], period);
  assert.equal(series.length, 5);
  assert.equal(new Set(series.map(item => item.id)).size, 5);
  const nonToken = series.find(item => item.meter === 'Transactions');
  assert.equal(nonToken.hasTokens, false);
  assert.equal(nonToken.points[1].tokenQuantity, null);
  assert.equal(nonToken.points[1].quantity, 0);
  assert.equal(nonToken.points[1].cost, 0);
  assert.equal(nonToken.points.filter(point => point.cost !== null).length, 1);
  assert.deepEqual(billingSeries([], period), []);
});
