import test from 'node:test';
import assert from 'node:assert/strict';
import { totalTokenSource } from '../token-consumption.js';

const period = { from: '2026-11-17T01:00:00.000Z', to: '2026-11-17T02:00:00.000Z', interval: 'PT1M', minutes: 60 };
const source = (id, values, extra = {}) => ({ id, period, scope: 'fixture-resource', status: 'available', unit: 'Count', aggregation: 'Total',
  samples: values.map((value, index) => ({ time: new Date(Date.parse(period.from) + index * 60000).toISOString(), value })), ...extra });

test('Token consumption pairs input/output by minute and retains real zero and gaps', () => {
  const result = totalTokenSource([source('input', [10, 0, 20, null]), source('output', [5, 0, null, 2]), source('calls', [900, 900, 900, 900])], period, period.to);
  assert.equal(result.unit, 'Tokens');
  assert.equal(result.samples.length, 60);
  assert.deepEqual(result.samples.slice(0, 4).map(point => point.value), [15, 0, null, null]);
  assert.equal(result.value, 15);
  assert.equal(result.observedMinutes, 2);
});

test('request-only or unsupported Token data never becomes Token usage or zero', () => {
  for (const sources of [
    [source('calls', [200])],
    [source('input', [200]), source('output', [], { status: 'unsupported' })],
    [source('input', [200]), source('output', [10], { unit: 'Bytes' })],
    [source('input', [200]), source('output', [10], { scope: 'another-resource' })],
  ]) {
    const result = totalTokenSource(sources, period, period.to);
    assert.equal(result.value, null);
    assert.ok(result.samples.every(point => point.value === null));
    assert.notEqual(result.status, 'available');
  }
});
