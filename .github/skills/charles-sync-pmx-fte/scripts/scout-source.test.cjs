const test = require('node:test');
const assert = require('node:assert/strict');
const { collectSource, selectPartner, cookieHeader, createReader } = require('./Read-ScoutSource.cjs');

const portfolio = [{ PartnerOneId: '123' }, { PartnerOneId: '456' }];
const account = mpn => ({ partnerNetworkId: mpn, accountTypeName: 'PartnerGlobal', accountId: `account-${mpn}` });
const source = overrides => async endpoint => {
  if (endpoint.includes('partnerSearch')) return [account(new URL('https://fixture.test' + endpoint).searchParams.get('q'))];
  if (endpoint.includes('/summary')) return overrides?.summary ?? { data: [{ solutionAreas: { fixture: { score: 0 } } }] };
  if (endpoint.includes('/enrolment')) return overrides?.enrolment ?? { data: [{ programName: 'FixtureASP' }] };
  if (endpoint.includes('/prequalifications')) return overrides?.prequalifications ?? { data: [{ active: true, enrolmentEligibility: 'Fail' }] };
  if (endpoint.includes('/ResourceData/')) return { data: { prequalification: { requirements: [{ minimum: 3 }] } } };
  throw new Error('Unexpected fixture request.');
};

test('requires a unique exact global identity, never the first search result', () => {
  assert.equal(selectPartner([account('999'), account('123')], '123').partnerNetworkId, '123');
  for (const rows of [[account('999')], [account('123'), account('123')],
    [{ ...account('123'), accountTypeName: 'PartnerLocation' }], 'login page']) {
    assert.throws(() => selectPartner(rows, '123'), /identity|array/);
  }
});

test('retrieves every mapped partner and program and retains source values without inventing reports', async () => {
  const calls = [];
  const get = source();
  const result = await collectSource(portfolio, async endpoint => {
    calls.push(endpoint);
    return get(endpoint);
  }, { FixtureASP: 'fixture' });
  assert.equal(result.complete, true);
  assert.deepEqual(result.partners.map(row => row.mpn), ['123', '456']);
  assert.equal(result.partners[0].summary.data[0].solutionAreas.fixture.score, 0);
  assert.equal(result.partners[0].programs.FixtureASP.prequalifications.data[0].enrolmentEligibility, 'Fail');
  assert.equal(result.partners[0].programs.FixtureASP.resource.data.prequalification.requirements[0].minimum, 3);
  assert.equal(calls.filter(endpoint => endpoint.includes('/prequalifications')).length, 2);
  assert.equal(calls.filter(endpoint => endpoint.includes('/ResourceData/')).length, 1);
  assert.equal(result.html, undefined);
});

test('blocks incomplete data, unknown program routes, duplicate IDs and aliased accounts', async () => {
  for (const overrides of [{ summary: { data: [] } }, { enrolment: { data: [] } },
    { prequalifications: { data: [] } },
    { enrolment: { data: [{ programName: 'NewASP' }] } }]) {
    await assert.rejects(collectSource(portfolio, source(overrides), { FixtureASP: 'fixture' }));
  }
  await assert.rejects(collectSource([portfolio[0], portfolio[0]], source(), { FixtureASP: 'fixture' }), /unique/);
  const get = source();
  await assert.rejects(collectSource(portfolio, endpoint => endpoint.includes('partnerSearch')
    ? Promise.resolve([{ ...account(new URL('https://fixture.test' + endpoint).searchParams.get('q')), accountId: 'same' }])
    : get(endpoint), { FixtureASP: 'fixture' }), /same Scout account/);
});

test('restricts cookie scope and never sends it to another host or a sibling path', () => {
  const cookie = { name: 'session', value: 'fixture-secret', domain: '.partnerprograms.microsoft.com',
    path: '/membership', secure: true };
  assert.equal(cookieHeader([cookie], 'https://api.partnerprograms.microsoft.com/membership/x'), 'session=fixture-secret');
  for (const target of ['https://unrelated.test/membership/x',
    'https://api.partnerprograms.microsoft.com/membership-other', 'http://api.partnerprograms.microsoft.com/membership/x']) {
    assert.equal(cookieHeader([cookie], target), '');
  }
  assert.equal(cookieHeader([{ ...cookie, expires: 1 }],
    'https://api.partnerprograms.microsoft.com/membership/x'), '');
});

test('retries transient GET failures but rejects login payloads and unauthorized destinations', async () => {
  const context = { cookies: [], appToken: 'fixture-token', userAgent: 'fixture' };
  const response = (status, type = 'application/json') => ({
    ok: status === 200, status, headers: new Headers({ 'content-type': type }), json: async () => ({ source: true })
  });
  const calls = [];
  const reader = createReader(context, async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) throw new TypeError('Fixture temporary connection failure');
    return response(calls.length === 2 ? 503 : 200);
  }, async () => {});
  assert.deepEqual(await reader('/en-us/dashboard/mpn/program/api/partnerSearch?q=123'), { source: true });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.options.method === 'GET' && call.options.redirect === 'error'));
  await assert.rejects(reader('https://unrelated.test/api'), /only allows/);
  const login = createReader(context, async () => response(200, 'text/html'));
  await assert.rejects(login('/en-us/dashboard/mpn/program/api/partnerSearch'), /non-JSON/);
  const unauthorized = createReader(context, async () => response(401));
  await assert.rejects(unauthorized('/en-us/dashboard/mpn/program/api/partnerSearch'), /HTTP 401/);
});
