const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSnapshot, createReader, refreshSnapshot, sourceStatus } = require('./refresh-pmx-projects');

const id = (number) => `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`;
const suffix = '@OData.Community.Display.V1.FormattedValue';
const response = (body, status = 200) => ({ ok:status === 200, status, json:async () => body });
const ownerToken = `fixture.${Buffer.from(JSON.stringify({ upn:'chenxideng@microsoft.com', oid:id(9) })).toString('base64url')}.fixture`;

test('reads every page with GET and preserves collection IDs', async () => {
  const requests = [];
  const reader = createReader('fixture-token', async (url, options) => {
    requests.push({ url, options });
    return response(requests.length === 1
      ? { '@odata.count':2, value:[{ gps_projectid:id(1) }], '@odata.nextLink':'https://microsoftsales.crm.dynamics.com/api/data/v9.2/gps_projects?$skiptoken=next' }
      : { value:[{ gps_projectid:id(2) }] });
  });
  const rows = await reader.collection('gps_projects?$count=true', 'gps_projectid', 'projects');
  assert.deepEqual(rows.map((row) => row.gps_projectid), [id(1), id(2)]);
  assert.equal(reader.pages.projects, 2);
  assert.ok(requests.every(({ options }) => options.method === 'GET'));
  assert.ok(requests.every(({ options }) => options.headers.Prefer.includes('maxpagesize=50')));
});

test('rejects incomplete or duplicate collections, HTTP errors and pagination loops', async () => {
  for (const body of [
    { '@odata.count':2, value:[{ gps_projectid:id(1) }] },
    { '@odata.count':2, value:[{ gps_projectid:id(1) }, { gps_projectid:id(1) }] },
    { value:[] },
    { '@odata.count':0, value:[], '@odata.nextLink':'https://microsoftsales.crm.dynamics.com/api/data/v9.2/gps_projects?$count=true' }
  ]) {
    const reader = createReader('fixture-token', async () => response(body));
    await assert.rejects(reader.collection('gps_projects?$count=true', 'gps_projectid'));
  }
  const reader = createReader('fixture-token', async () => response({}, 403));
  await assert.rejects(reader.get('WhoAmI'), /HTTP 403/);
});

test('never sends a credential to a pagination link outside the CRM API', async () => {
  let calls = 0;
  const reader = createReader('fixture-token', async () => {
    calls++;
    return response({ '@odata.count':1, value:[], '@odata.nextLink':'https://example.test/api/data/v9.2/gps_projects' });
  });
  await assert.rejects(reader.collection('gps_projects?$count=true', 'gps_projectid'), /authorized CRM API/);
  assert.equal(calls, 1);
  await assert.rejects(reader.get('https://microsoftsales.crm.dynamics.com/other'), /authorized CRM API/);
  assert.equal(calls, 1);
});

test('preserves exact source statuses, dates and complete child fields without deriving completion', () => {
  const project = {
    gps_projectid:id(1), gps_name:'FY27 - HKT Limited - Workshop',
    gps_projectstatus:921860002, [`gps_projectstatus${suffix}`]:'Completed',
    gps_projectstartdate:'2026-10-22T16:00:00Z',
    [`gps_projectstartdate${suffix}`]:'10/23/2026',
    [`gps_projecttype${suffix}`]:'Pioneer Innovation (Workshop, Deal support etc)',
    statecode:0,
    deliverables:[{
      gps_deliverablesid:id(2), gps_name:'Delivery', gps_progressstate:921860001,
      gps_deliverableenddate:'2026-11-01T00:00:00Z',
      tasks:[{
        gps_taskid:id(3), gps_name:'Task', gps_progressstate:921860003,
        [`gps_progressstate${suffix}`]:'On Hold', gps_spenthours:0,
        gps_startdate:'2026-10-23T00:00:00Z', gps_taskenddate:'2026-09-27T16:00:00Z'
      }]
    }]
  };
  const snapshot = buildSnapshot([project], 'Fixture', { complete:true });
  const actual = snapshot.projects[0];
  assert.equal(actual.status, 'Completed');
  assert.equal(actual.startDate, '10/23/2026');
  assert.equal(actual.partner, 'HKT Limited');
  assert.equal(actual.deliverables[0].status, 'In Progress');
  assert.equal(actual.deliverables[0].endDate, '2026-11-01T00:00:00Z');
  assert.equal(actual.deliverables[0].tasks[0].status, 'On Hold');
  assert.equal(actual.deliverables[0].tasks[0].hours, 0);
  assert.equal(actual.deliverables[0].tasks[0].endDate, '2026-09-27T16:00:00Z');
  assert.equal(actual.fields.gps_projectstatus, 'Completed');
  assert.equal(snapshot.readOnly, true);
  assert.throws(() => buildSnapshot([{ ...project, gps_projectstatus:undefined, [`gps_projectstatus${suffix}`]:undefined }], 'Fixture', {}), /authoritative/);
});

test('keeps the existing inactive/deleted exclusion and reports its coverage explicitly', () => {
  const base = { gps_projectid:id(1), gps_name:'Project', gps_projectstatus:921860001, statecode:0, deliverables:[] };
  const snapshot = buildSnapshot([
    base,
    { ...base, gps_projectid:id(2), statecode:1 },
    { ...base, gps_projectid:id(3), [`gps_projectstatus${suffix}`]:'Deleted' }
  ], 'Fixture', { sourceProjects:3 });
  assert.equal(snapshot.coverage.includedProjects, 1);
  assert.equal(snapshot.coverage.excludedProjects, 2);
  assert.equal(snapshot.projects[0].id, id(1));
});

test('uses the current native Solution Area String, preserving explicit clearing and legacy-only records', () => {
  const project = {
    gps_projectid:id(1), gps_name:'# FY27 - Eastech - Workshop',
    gps_projectstatus:921860001, statecode:0, deliverables:[],
    gps_solutionarea:7, [`gps_solutionarea${suffix}`]:'Legacy area'
  };
  for (const [current, expected] of [
    ['Cloud and AI Platforms,AI Business Solutions', 'Cloud and AI Platforms,AI Business Solutions'],
    ['', ''], [null, 'Legacy area'], [undefined, 'Legacy area']
  ]) {
    const snapshot = buildSnapshot([{ ...project, gps_solutionareap:current }], 'Fixture', {});
    assert.equal(snapshot.projects[0].solutionArea, expected);
  }
});

test('reads deliverable progress from statuscode without confusing Active record state with progress', () => {
  const project = {
    gps_projectid:id(1), gps_name:'FY27 - Partner - Offer', gps_projectstatus:921860001,
    [`gps_projectstatus${suffix}`]:'In progress',
    statecode:0, statuscode:1, [`statuscode${suffix}`]:'Active',
    deliverables:[{
      gps_deliverablesid:id(2), gps_name:'Completed delivery',
      statuscode:921860002, [`statuscode${suffix}`]:'Completed',
      statecode:0, [`statecode${suffix}`]:'Active', tasks:[]
    }]
  };
  const snapshot = buildSnapshot([project], 'Fixture', {});
  assert.equal(snapshot.projects[0].status, 'In Progress');
  assert.equal(snapshot.projects[0].fields.gps_projectstatus, 'In progress');
  assert.equal(snapshot.projects[0].deliverables[0].status, 'Completed');
  assert.throws(() => buildSnapshot([{
    ...project, gps_projectstatus:undefined, [`gps_projectstatus${suffix}`]:undefined
  }], 'Fixture', {}), /authoritative/);
});

test('normal full refresh retains valid Inactive Deliverables and Tasks without inventing completion or dropping records', async () => {
  const deliverableId = '9a73173a-c6e4-f111-84e8-70a8a5427d4d';
  const project = {
    gps_projectid:id(1), gps_name:'FY27 - Fixture - Offer', modifiedon:'2026-11-20T10:54:54Z',
    gps_projectstatus:921860001, [`gps_projectstatus${suffix}`]:'In progress',
    statecode:0, [`statecode${suffix}`]:'Active'
  };
  const inactive = { statuscode:2, [`statuscode${suffix}`]:'Inactive', statecode:1, [`statecode${suffix}`]:'Inactive' };
  const deliverable = { gps_deliverablesid:deliverableId, gps_name:'Inactive delivery', ...inactive };
  const task = { gps_taskid:id(3), gps_name:'Inactive task', gps_taskenddate:'2026-09-27T16:00:00Z', ...inactive };
  const before = JSON.stringify({ project, deliverable, task });
  const requests = [];
  const snapshot = await refreshSnapshot(ownerToken, async (input, options) => {
    requests.push({ input, options });
    const url = new URL(input);
    if (url.pathname.endsWith('/WhoAmI')) return response({ UserId:id(8) });
    if (url.pathname.includes('/systemusers(')) return response({ fullname:'Fixture', azureactivedirectoryobjectid:id(9) });
    if (url.pathname.endsWith('/gps_projects')) return response({ '@odata.count':1, value:[{ ...project }] });
    if (url.pathname.endsWith('/gps_deliverableses')) return response({ '@odata.count':1, value:[{ ...deliverable }] });
    if (url.pathname.endsWith('/gps_tasks')) return response({ '@odata.count':1, value:[{ ...task }] });
    throw new Error('Unexpected fixture request.');
  });
  assert.equal(snapshot.coverage.complete, true);
  assert.equal(snapshot.coverage.sourceDeliverables, 1);
  assert.equal(snapshot.coverage.sourceTasks, 1);
  assert.equal(snapshot.projects[0].status, 'In Progress');
  assert.equal(snapshot.projects[0].deliverables.length, 1);
  const actual = snapshot.projects[0].deliverables[0];
  assert.equal(actual.id, deliverableId);
  assert.equal(actual.status, 'Inactive');
  assert.equal(actual.fields.statuscode, 'Inactive');
  assert.equal(actual.fields.statecode, 'Inactive');
  assert.equal(actual.tasks.length, 1);
  assert.equal(actual.tasks[0].status, 'Inactive');
  assert.equal(actual.tasks[0].endDate, task.gps_taskenddate);
  assert.ok(requests.every(({ options }) => options.method === 'GET'));
  assert.equal(JSON.stringify({ project, deliverable, task }), before);
});

test('Project record-state labels never substitute for missing business progress', () => {
  for (const [statuscode, statecode, label] of [[1, 0, 'Active'], [2, 1, 'Inactive']]) {
    assert.throws(() => sourceStatus({
      gps_projectid:id(1), statuscode, statecode,
      [`statuscode${suffix}`]:label, [`statecode${suffix}`]:label
    }), /no authoritative project\/progress status/);
  }
  assert.throws(() => buildSnapshot([{
    gps_projectid:id(1), gps_name:'Project without business progress',
    statuscode:1, [`statuscode${suffix}`]:'Active', statecode:0, deliverables:[]
  }], 'Fixture', {}), /no authoritative project\/progress status/);
});

test('rejects a different PMX identity before reading projects', async () => {
  let requests = 0;
  await assert.rejects(refreshSnapshot(ownerToken, async () => {
    requests++;
    return response(requests === 1 ? { UserId:id(1) } : { azureactivedirectoryobjectid:id(10) });
  }), /portal owner/);
  assert.equal(requests, 2);
});

test('accepts the CRM email alias only when its directory identity matches the authenticated owner', async () => {
  const snapshot = await refreshSnapshot(ownerToken, async (url) => {
    if (url.endsWith('/WhoAmI')) return response({ UserId:id(1) });
    if (url.includes('/systemusers(')) return response({
      fullname:'Fixture', internalemailaddress:'charles.deng@microsoft.com',
      azureactivedirectoryobjectid:id(9)
    });
    return response({ '@odata.count':0, value:[] });
  });
  assert.equal(snapshot.owner, 'Fixture');
  assert.equal(snapshot.coverage.complete, true);
});

test('fails rather than publishing partial child data or a changed project set', async () => {
  for (const failChild of [true, false]) {
    await assert.rejects(refreshSnapshot(ownerToken, async (url) => {
      if (url.endsWith('/WhoAmI')) return response({ UserId:id(1) });
      if (url.includes('/systemusers(')) return response({
        fullname:'Fixture', internalemailaddress:'chenxideng@microsoft.com',
        azureactivedirectoryobjectid:id(9)
      });
      if (url.includes('/gps_deliverableses?')) return failChild
        ? response({}, 503) : response({ '@odata.count':0, value:[] });
      const final = url.includes('$select=');
      return response({
        '@odata.count':1,
        value:[{ gps_projectid:id(2), modifiedon:final ? '2026-10-24' : '2026-10-23', gps_projectstatus:921860001 }]
      });
    }), failChild ? /HTTP 503/ : /changed during/);
  }
});
