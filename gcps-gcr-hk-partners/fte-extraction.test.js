const test = require('node:test');
const assert = require('node:assert/strict');
const {
  captureFteQuery,
  configureQuery,
  configureMappingQuery,
  decodeRows,
  executeQuery,
  fteMetrics
} = require('./sync-synnex-2t-fte');
const { buildPortalSnapshot } = require('./sync-portal-fte');

const schema = [
  { N: 'G0' },
  { N: 'G1', DN: 'D0' },
  ...Array.from({ length: 19 }, (_, index) => ({ N: `M${index}` }))
];

function responseFor(rows, overrides = {}) {
  const names = [...new Set(rows.map(row => row.G1))];
  return {
    results: [{
      result: {
        data: {
          dsr: {
            DS: [{
              IC: true,
              ValueDicts: { D0: names },
              PH: [{
                DM1: rows.map((row, index) => ({
                  ...(index === 0 ? { S: schema } : {}),
                  C: [row.G0, names.indexOf(row.G1),
                    ...Array.from({ length: 19 }, (_, metric) => row[`M${metric}`])]
                }))
              }],
              ...overrides
            }]
          }
        }
      }
    }]
  };
}

function responseWithSubtotal(rows) {
  const response = responseFor(rows);
  const ds = response.results[0].result.data.dsr.DS[0];
  const ids = [...new Set(rows.map(row => row.G0))];
  ds.ValueDicts = { D0: ids, D1: ds.ValueDicts.D0 };
  ds.PH[0].DM1.forEach((entry, index) => {
    entry.C[0] = ids.indexOf(rows[index].G0);
    if (entry.S) entry.S = [
      { N: 'G0', T: 1, DN: 'D0' },
      { N: 'G1', T: 1, DN: 'D1' },
      ...Array.from({ length: 19 }, (_, metric) => ({
        N: `M${metric}`, T: [2, 5].includes(metric) ? 3 : 4
      }))
    ];
  });
  ds.PH.unshift({ DM0: [{ C: Array(19).fill(999) }] });
  return response;
}

function row(id, name, enrollment, completed = 0) {
  return {
    G0: id, G1: name,
    ...Object.fromEntries(Array.from({ length: 19 }, (_, index) => [`M${index}`, null])),
    M0: enrollment, M6: 0, M18: completed
  };
}

function payload() {
  return {
    queries: [{ Query: { Commands: [{ SemanticQueryDataShapeCommand: {
      Query: {
        From: [{ Name: 'f', Entity: 'FTE Data', Type: 0 }],
        Select: ['PartnerOneID_EI', 'PartnerOneName'].map(Property => ({
          Column: { Expression: { SourceRef: { Source: 'f' } }, Property }
        })),
        Where: []
      },
      Binding: { DataReduction: { Primary: { Window: { Count: 500 } } } }
    } }] } }]
  };
}

const command = value => value.queries[0].Query.Commands[0].SemanticQueryDataShapeCommand;
const queryOptions = {
  idProperty: 'PartnerOneID_EI', nameProperty: 'PartnerOneName',
  filterProperty: null, values: []
};

function mockFteBrowser(t, failure) {
  const commands = [];
  const request = {
    url: 'https://fixture.invalid/QueryExecutionService/automatic/public/query',
    postData: 'GH300'
  };
  let closed = 0;
  class FixtureSocket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(value) {
      const { id, method, params } = JSON.parse(value);
      commands.push({ method, params });
      const failed = failure === method
        || failure === `${method}:${params.enabled}`;
      const emit = message => this.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify(message)
      }));
      queueMicrotask(() => {
        emit(failed ? { id, error: { message: 'Fixture CDP failure' } } : { id, result: {} });
        if (method === 'Page.reload' && !failed) {
          emit({ method: 'Network.requestWillBeSent', params: { request } });
        }
      });
    }
    close() {
      closed++;
    }
  }
  t.mock.method(globalThis, 'WebSocket', function () { return new FixtureSocket(); });
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => [{
      type: 'page',
      title: 'Frontier Transformation Engineer Dashboard',
      webSocketDebuggerUrl: 'ws://fixture.invalid'
    }]
  }));
  return { commands, request, closed: () => closed };
}

test('captures hidden-tab FTE queries with temporary background focus and restores it', async t => {
  const browser = mockFteBrowser(t);
  assert.deepEqual(await captureFteQuery(), browser.request);
  assert.deepEqual(browser.commands, [
    { method: 'Page.enable', params: {} },
    { method: 'Network.enable', params: { maxPostDataSize: 10000000 } },
    { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } },
    { method: 'Page.reload', params: { ignoreCache: true } },
    { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: false } }
  ]);
  assert.equal(browser.closed(), 1);
});

for (const failure of ['Page.reload', 'Emulation.setFocusEmulationEnabled:false']) {
  test(`surfaces ${failure} errors and closes the FTE session after restoring background focus`, async t => {
    const browser = mockFteBrowser(t, failure);
    await assert.rejects(captureFteQuery(), /CDP command failed: Fixture CDP failure/);
    assert.deepEqual(browser.commands.at(-1), {
      method: 'Emulation.setFocusEmulationEnabled', params: { enabled: false }
    });
    assert.equal(browser.closed(), 1);
  });
}

test('failed background-focus setup prevents reload and still closes the FTE session', async t => {
  const browser = mockFteBrowser(t, 'Emulation.setFocusEmulationEnabled:true');
  await assert.rejects(captureFteQuery(), /CDP command failed: Fixture CDP failure/);
  assert.ok(browser.commands.every(command => command.method !== 'Page.reload'));
  assert.equal(browser.closed(), 1);
});

test('metric and mapping queries raise only the row window and preserve query projections', () => {
  const metric = configureQuery(payload(), 'PartnerOneID_EI', 'PartnerOneName', null, []);
  const mapping = configureMappingQuery(payload(), ['Example']);
  for (const value of [metric, mapping]) {
    assert.equal(command(value).Binding.DataReduction.Primary.Window.Count, 30000);
    assert.equal(command(value).Query.Select.length, 2);
  }
  assert.equal(command(metric).Query.Select[0].Column.Property, 'PartnerOneID_EI');
  assert.equal(command(mapping).Query.Select[0].Column.Property, 'Reseller PartnerOne ID');
  assert.throws(() => configureMappingQuery({ queries: [] }, []), /projection shape/);
  const missingWindow = payload();
  delete command(missingWindow).Binding;
  assert.throws(() => configureMappingQuery(missingWindow, []), /row window/);
});

test('complete actual-shaped compact responses retain every row and all 19 null/zero metrics', () => {
  const rows = Array.from({ length: 4182 }, (_, index) => row(index, `Partner ${index}`, index % 2 ? null : 0));
  assert.deepEqual(decodeRows(responseFor(rows)), rows);
  assert.equal(decodeRows(responseFor(rows.slice(0, 3999))).length, 3999);
  assert.deepEqual(decodeRows(responseFor([])), []);
  assert.deepEqual(decodeRows(responseFor([rows[0]], { RT: [] })), [rows[0]]);
  const metrics = fteMetrics(decodeRows(responseFor([rows[0]]))[0]);
  assert.equal(Object.values(metrics).flatMap(Object.values).length, 19);
  assert.equal(metrics.journey.enrollment, 0);
  assert.equal(metrics.journey.journeyCompleted, null);
});

test('complete subtotal and data partitions decode dictionary identities and ignore subtotal metrics', () => {
  for (const count of [4182, 3999]) {
    const rows = Array.from({ length: count }, (_, index) => row(String(index), `Partner ${index}`, index % 2 ? null : 0));
    const response = responseWithSubtotal(rows);
    assert.deepEqual(decodeRows(response), rows);
    response.results[0].result.data.dsr.DS[0].PH.reverse();
    assert.deepEqual(decodeRows(response), rows);
  }
  assert.deepEqual(decodeRows(responseWithSubtotal([])), []);
});

test('capped identity dictionaries allow inline strings and repeat their decoded values', () => {
  const rows = Array.from({ length: 100 }, (_, index) => row(String(index), `Partner ${index}`, 4));
  const response = responseWithSubtotal(rows);
  const ds = response.results[0].result.data.dsr.DS[0];
  const compactRows = ds.PH[1].DM1;
  const inline = row('100', 'Prime Amigos Co Limited', 4);
  const repeatMask = 1696252;
  const nullMask = 393216;
  compactRows.push({
    R: repeatMask,
    'Ø': nullMask,
    C: [inline.G0, inline.G1, ...Array.from({ length: 19 }, (_, metric) => inline[`M${metric}`])]
      .filter((_, index) => ((repeatMask | nullMask) & (1 << index)) === 0)
  });
  compactRows.push({ R: (1 << 21) - 1 });
  assert.equal(ds.ValueDicts.D0.length, 100);
  assert.equal(ds.ValueDicts.D1.length, 100);
  assert.deepEqual(decodeRows(response), [...rows, inline, inline]);

  for (const columnIndex of [0, 1]) {
    const original = compactRows[100].C[columnIndex];
    for (const invalid of [100, -1, 1.5, {}, null, true, undefined]) {
      compactRows[100].C[columnIndex] = invalid;
      assert.throws(() => decodeRows(response), /dictionary reference/);
    }
    compactRows[100].C[columnIndex] = original;
  }
  for (const invalidDictionary of [undefined, {}, 'not an array']) {
    ds.ValueDicts.D1 = invalidDictionary;
    assert.throws(() => decodeRows(response), /dictionary reference/);
  }
});

test('truncated, restart-token, and absent completeness results cannot decode as missing partners', () => {
  const truncatedRows = Array.from({ length: 499 }, (_, index) => row(index, `Partner ${index}`, 0));
  assert.throws(() => decodeRows(responseFor(truncatedRows, { IC: false, RT: ['next'] })), /Refusing truncated source data/);
  for (const overrides of [{ IC: false }, { IC: false, RT: ['next'] }, { RT: ['next'] }, { IC: undefined }]) {
    assert.throws(() => decodeRows(responseFor([row(1, 'Example', 4)], overrides)), /incomplete/);
  }
});

test('malformed datasets and row shapes fail rather than returning empty or partial data', () => {
  for (const malformed of [
    null, {}, { results: [] }, responseFor([], { PH: [] }), responseFor([], { PH: [{}] }),
    responseFor([], { PH: [{ DM0: [] }] }),
    responseFor([], { PH: [{ DM1: [] }, { DM1: [] }] }),
    responseFor([], { PH: [{ DM0: [] }, { DM1: [] }, { DM1: [] }] }),
    responseFor([], { PH: [{ DM1: [] }, {}] }),
    responseFor([], { PH: [{ DM1: [] }, { DM0: [], DM1: null }] })
  ]) {
    assert.throws(() => decodeRows(malformed), /expected/);
  }
  const response = responseFor([row(1, 'Example', 4)]);
  const compact = response.results[0].result.data.dsr.DS[0].PH[0].DM1[0];
  const original = structuredClone(compact);
  delete compact.S;
  assert.throws(() => decodeRows(response), /schema/);
  Object.assign(compact, structuredClone(original), { S: schema.slice(0, -1) });
  assert.throws(() => decodeRows(response), /19 FTE metrics/);
  Object.assign(compact, structuredClone(original), { C: original.C.slice(0, -1) });
  assert.throws(() => decodeRows(response), /too few cells/);
  Object.assign(compact, structuredClone(original), { C: [...original.C, 9] });
  assert.throws(() => decodeRows(response), /too many cells/);
  Object.assign(compact, structuredClone(original));
  compact.C[1] = 99;
  assert.throws(() => decodeRows(response), /dictionary reference/);
});

test('repeat and null bitmaps decode without reapplying dictionaries to repeated values', () => {
  const first = row(1, 'Example', 4);
  const response = responseFor([first]);
  const ds = response.results[0].result.data.dsr.DS[0];
  ds.ValueDicts.D0 = [123, 'unused'];
  ds.PH[0].DM1.push({ R: (1 << 21) - 1 });
  ds.PH[0].DM1.push({ 'Ø': (1 << 21) - 1 });
  const decoded = decodeRows(response);
  assert.equal(decoded[0].G1, 123);
  assert.deepEqual(decoded[1], decoded[0]);
  assert.ok(Object.values(decoded[2]).every(value => value === null));
});

test('executeQuery validates completion, shape, JSON and preserves actual semantic errors', async t => {
  const request = { url: 'https://fixture.invalid/query', headers: {}, postData: JSON.stringify(payload()) };
  let text;
  let sent;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, text: async () => text };
  });
  text = JSON.stringify(responseWithSubtotal([row('1', 'Example', 4)]));
  assert.equal(decodeRows(await executeQuery(request, queryOptions)).length, 1);
  assert.equal(command(sent).Binding.DataReduction.Primary.Window.Count, 30000);
  await executeQuery(request, { mapping: true, values: ['Example'] });
  assert.equal(command(sent).Binding.DataReduction.Primary.Window.Count, 30000);
  assert.equal(command(sent).Query.Select[0].Column.Property, 'Reseller PartnerOne ID');
  for (const empty of [responseFor([]), responseWithSubtotal([])]) {
    text = JSON.stringify(empty);
    assert.deepEqual(decodeRows(await executeQuery(request, { mapping: true, values: ['Absent partner'] })), []);
  }
  text = JSON.stringify(responseFor([], { IC: false, RT: ['next'] }));
  await assert.rejects(executeQuery(request, queryOptions), /incomplete/);
  text = '{}';
  await assert.rejects(executeQuery(request, queryOptions), /expected single result dataset/);
  text = 'not JSON';
  await assert.rejects(executeQuery(request, queryOptions), /invalid JSON/);
  text = JSON.stringify({ results: [{ result: { data: { dsr: { DataShapes: [{
    'odata.error': { code: 'ModelFailure', message: { value: 'Fixture model unavailable' } }
  }] } } } }] });
  await assert.rejects(executeQuery(request, queryOptions), /semantic query failed: Fixture model unavailable/);
});

function snapshot(enriched, raw, reverse = false) {
  const sets = [
    { label: 'Enriched', rows: decodeRows(responseFor(enriched)) },
    { label: 'Raw', rows: decodeRows(responseFor(raw)) }
  ];
  return buildPortalSnapshot(reverse ? sets.reverse() : sets, '2026-11-05T07:30:00.000Z');
}

test('Enriched canonical metrics win over contradictory Raw projections without summing', () => {
  const enriched = [row(5307909, 'Lenovo Software', 4), row(1202533, 'TD-Synnex', 4, 1)];
  const raw = [row(5307909, 'Lenovo', null), row(1202533, 'TD SYNNEX', 5, 2)];
  const result = snapshot(enriched, raw);
  assert.deepEqual(result, snapshot(enriched, raw, true));
  assert.equal(result.partners.length, 10);
  assert.deepEqual(result.queryResults, { Enriched: 2, Raw: 2 });
  for (const name of ['Lenovo', 'TD-Synnex']) {
    const partner = result.partners.find(item => item.partner === name);
    assert.equal(partner.status, 'Matched');
    assert.equal(partner.source, 'Enriched');
    assert.deepEqual(partner.sourceProjection, { idProperty: 'PartnerOneID_EI', nameProperty: 'PartnerOneName' });
    assert.equal(partner.fte.journey.enrollment, 4);
    assert.equal(partner.fte.m1.gh300, 0);
    assert.equal(partner.fte.m1.ai103, null);
  }
  assert.equal(result.partners.find(item => item.partner === 'Lenovo').partnerOneName, 'Lenovo Software');
  assert.equal(result.partners.find(item => item.partner === 'TD-Synnex').fte.m3.completed, 1);
});

test('Raw fallback is labelled and canonical identity takes precedence even across name aliases', () => {
  const result = snapshot([row(1, 'Canonical Identity', 4)], [row(1, 'Lenovo', null), row(2, 'Superhub Limited', 0)]);
  const lenovo = result.partners.find(item => item.partner === 'Lenovo');
  assert.equal(lenovo.source, 'Enriched');
  assert.equal(lenovo.partnerOneName, 'Canonical Identity');
  assert.equal(lenovo.fte.journey.enrollment, 4);
  const superhub = result.partners.find(item => item.partner === 'Superhub');
  assert.equal(superhub.source, 'Raw');
  assert.equal(superhub.sourceProjection.idProperty, 'Partner One ID');
  assert.equal(superhub.fte.journey.enrollment, 0);
  const missing = result.partners.find(item => item.partner === 'HKT');
  assert.equal(missing.status, 'Not found');
  assert.equal(missing.fte, null);
});

test('distinct matching IDs stay ambiguous and duplicate metrics cannot silently overwrite', () => {
  const result = snapshot([row(1, 'Lenovo Software', 4)], [row(2, 'Lenovo', 5)]);
  const lenovo = result.partners.find(item => item.partner === 'Lenovo');
  assert.equal(lenovo.status, 'Ambiguous');
  assert.equal(lenovo.candidateCount, 2);
  assert.equal(lenovo.fte, null);
  assert.deepEqual(lenovo.candidates.map(candidate => candidate.source), ['Enriched', 'Raw']);
  assert.throws(() => snapshot([row(1, 'Lenovo', 4), row(1, 'Lenovo', 5)], []), /Conflicting FTE metrics in Enriched/);
  assert.throws(() => snapshot([], [row(1, 'Lenovo', 0), row(1, 'Lenovo', null)]), /Conflicting FTE metrics in Raw/);
  assert.throws(() => snapshot([row(1, 'Lenovo', 4), row(1, 'Lenovo Software', 5)], []), /Conflicting/);
  assert.equal(snapshot([row(1, 'Lenovo', 4), row(1, 'Lenovo', 4)], []).queryResults.Enriched, 1);
  assert.throws(() => buildPortalSnapshot([{ label: 'Raw', rows: [] }]), /Missing or duplicate Enriched/);
});

test('unavailable IDs are name-scoped and never exported as traceable IDs', () => {
  const result = snapshot([
    row('N/A', 'Unrelated One', 8),
    row('N/A', 'Unrelated Two', 3),
    row('N/A', 'Lenovo', 4),
    row('N/A', 'Superhub', 0)
  ], [row(null, 'Lenovo', 9)]);
  assert.equal(result.queryResults.Enriched, 4);
  for (const name of ['Lenovo', 'Superhub']) {
    const partner = result.partners.find(item => item.partner === name);
    assert.equal(partner.status, 'Matched');
    assert.equal(partner.candidateCount, 1);
    assert.equal(partner.partnerOneId, null);
    assert.equal(partner.candidates[0].partnerOneId, null);
    assert.equal(partner.source, 'Enriched');
    assert.equal(partner.fte.journey.enrollment, name === 'Lenovo' ? 4 : 0);
  }
  for (const unavailable of [null, undefined, '', 'N/A', 'unavailable', '12.5', '1e3', true, {}, -1, 1.5]) {
    const partner = snapshot([row(unavailable, 'Lenovo', null)], [])
      .partners.find(item => item.partner === 'Lenovo');
    assert.equal(partner.partnerOneId, null);
    assert.equal(partner.candidates[0].partnerOneId, null);
    assert.equal(partner.fte.journey.enrollment, null);
  }
});

test('same unavailable name retains duplicate conflict checks and numeric IDs stay distinct', () => {
  assert.throws(() => snapshot([
    row('N/A', 'Unrelated One', 4), row('N/A', 'Unrelated One', 5)
  ], []), /Conflicting FTE metrics in Enriched projection for name:UNRELATED ONE/);
  assert.throws(() => snapshot([], [
    row('N/A', 'Lenovo', 0), row(null, 'Lenovo', null)
  ]), /Conflicting FTE metrics in Raw projection for name:LENOVO/);
  assert.equal(snapshot([
    row('N/A', 'Lenovo', 4), row(null, 'Lenovo', 4)
  ], []).queryResults.Enriched, 1);
  const partner = snapshot([
    row('123', 'Lenovo', 4), row(456, 'Lenovo', 5)
  ], []).partners.find(item => item.partner === 'Lenovo');
  assert.equal(partner.status, 'Ambiguous');
  assert.deepEqual(partner.candidates.map(candidate => candidate.partnerOneId), ['123', '456']);
});
