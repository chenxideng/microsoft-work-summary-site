const fs = require('node:fs/promises');
const path = require('node:path');
const { isFy27ProjectName } = require('./pmx-pioneer-project-names');

const CRM_URL = 'https://microsoftsales.crm.dynamics.com';
const API_URL = `${CRM_URL}/api/data/v9.2/`;
const APP_ID = '33241e95-ccc7-ee11-907b-6045bdef6f72';
const FORMATTED = '@OData.Community.Display.V1.FormattedValue';
const STATUS_FIELDS = ['gps_projectstatus', 'gps_project_status', 'gps_progressstate', 'gps_status', 'gps_state', 'statuscode'];
const STATUS_LABELS = { 921860000:'Not Started', 921860001:'In Progress', 921860002:'Completed' };

function formatted(record, field) {
  return record[`${field}${FORMATTED}`] ?? record[field] ?? '';
}

function first(record, fields) {
  return fields.map((field) => formatted(record, field)).find((value) => String(value).trim()) ?? '';
}

function status(record, { includeRecordState = false } = {}) {
  for (const field of STATUS_FIELDS) {
    const label = record[`${field}${FORMATTED}`];
    if (typeof label === 'string' && label.trim()
      && !(!includeRecordState && field === 'statuscode' && /^(active|inactive)$/i.test(label.trim()))) {
      return Object.values(STATUS_LABELS).find((standard) => standard.toLowerCase() === label.trim().toLowerCase()) || label.trim();
    }
  }
  for (const field of STATUS_FIELDS) {
    if (STATUS_LABELS[record[field]]) return STATUS_LABELS[record[field]];
  }
  const recordId = record.gps_projectid || record.gps_deliverablesid || record.gps_taskid || 'unknown';
  const statusFields = Object.fromEntries(Object.entries(record).filter(([key]) => /status|state|progress/i.test(key)));
  throw new Error(`PMX record ${recordId} has no authoritative project/progress status: ${JSON.stringify(statusFields)}`);
}

function deleted(record) {
  return Object.entries(record).some(([key, value]) =>
    key.endsWith(FORMATTED) && /status|state|progress/i.test(key)
    && /delet|cancel|abandon/i.test(String(value))
  );
}

function activeProject(record) {
  const label = record[`statecode${FORMATTED}`];
  return !deleted(record) && (label
    ? /^active$/i.test(String(label).trim())
    : record.statecode == null || Number(record.statecode) === 0);
}

function fields(record) {
  const result = {};
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith('@') || key.includes('@Microsoft.Dynamics.CRM.')) continue;
    if (key.endsWith(FORMATTED)) {
      result[key.slice(0, -FORMATTED.length)] = value;
    } else if (!(`${key}${FORMATTED}` in record) && value != null && typeof value !== 'object') {
      result[key] = value;
    }
  }
  return result;
}

function sourceFields(record) {
  return Object.fromEntries(Object.entries(record)
    .filter(([name, value]) => !name.includes('@') && (value === null || typeof value !== 'object'))
    .map(([name, value]) => [name, { value, formatted:record[`${name}${FORMATTED}`] ?? '' }]));
}

function recordUrl(entity, id) {
  return `${CRM_URL}/main.aspx?appid=${APP_ID}&pagetype=entityrecord&etn=${entity}&id=${id}`;
}

function guid(value) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(value))) {
    throw new Error('PMX returned an invalid record ID.');
  }
  return value;
}

function buildSnapshot(tree, owner, coverage, { includeAllChildren = false } = {}) {
  const mapRecord = (record, entity, idField) => ({
    id:guid(record[idField]),
    name:record.gps_name || '',
    status:status(record, { includeRecordState:entity !== 'gps_project' }),
    startDate:record.gps_startdate || '',
    endDate:record.gps_deliverableenddate || record.gps_taskenddate || record.gps_enddate || '',
    dueDate:record.gps_duedate || '',
    owner:formatted(record, '_ownerid_value'),
    createdAt:record.createdon || '',
    modifiedAt:record.modifiedon || '',
    url:recordUrl(entity, record[idField]),
    fields:fields(record),
    sourceFields:sourceFields(record)
  });
  const projects = tree.filter(activeProject).map((project) => {
    const name = project.gps_name || '';
    const account = first(project, [
      '_gps_pma_partneraccount_value', '_gps_partneraccount_value',
      '_gps_account_value', '_gps_customerid_value', '_gps_customer_value',
      '_gps_accountid_value', '_customerid_value'
    ]);
    const namePartner = name.split(' - ')[1] || '';
    return {
      ...mapRecord(project, 'gps_project', 'gps_projectid'),
      partner:isFy27ProjectName(name) ? (namePartner || account) : (account || namePartner),
      partnerAccount:account,
      startDate:formatted(project, 'gps_projectstartdate'),
      endDate:formatted(project, 'gps_projectenddate'),
      actualEndDate:formatted(project, 'gps_actualprojectenddate'),
      financialYear:formatted(project, 'gps_financialyear'),
      projectType:formatted(project, 'gps_projecttype'),
      phase:formatted(project, 'gps_projectphase'),
      priority:first(project, ['gps_priority', 'gps_projectpriority', 'gps_custompriority']),
      businessPriority:project.gps_businesspriority || '',
      objective:project.gps_objective || '',
      businessObjective:formatted(project, 'gps_businessobjectiv'),
      conversationType:formatted(project, 'gps_conversationtype'),
      conversation:formatted(project, 'gps_conversation'),
      solutionArea:project.gps_solutionareap ?? formatted(project, 'gps_solutionarea'),
      solutionPlay:formatted(project, 'gps_solutionplay'),
      offeringType:project.gps_offertype || '',
      marketplaceReadinessStage:project.gps_marketplacereadinessstage || '',
      notes:project.gps_notes || '',
      nextSteps:project.gps_nextsteps || '',
      blockers:project.gps_blockershelpneeded || '',
      estimatedMonthlyAcr:project.gps_estimatedmonthlyacr ?? null,
      opportunityEstimatedRevenue:project.gps_optyestimatedrevenue ?? null,
      copilotSeats:project.gps_copilotseats ?? null,
      monthlyActiveUsers:project.gps_monthlyactiveusers ?? null,
      deliverables:project.deliverables.filter((record) => includeAllChildren || !deleted(record)).map((deliverable) => ({
        ...mapRecord(deliverable, 'gps_deliverables', 'gps_deliverablesid'),
        deliveryMethod:formatted(deliverable, 'gps_deliverymethod'),
        comments:deliverable.gps_comments || '',
        tasks:deliverable.tasks.filter((record) => includeAllChildren || !deleted(record)).map((task) => ({
          ...mapRecord(task, 'gps_task', 'gps_taskid'),
          hours:task.gps_spenthours ?? null
        }))
      }))
    };
  });
  return {
    generatedAt:new Date().toISOString(),
    owner,
    sourceListUrl:`${CRM_URL}/main.aspx?appid=${APP_ID}&pagetype=entitylist&etn=gps_project&viewid=008b080f-47a6-ef11-8a6a-6045bd02ffaa&viewType=1039`,
    filter:'All projects owned by the current PMX user',
    readOnly:true,
    coverage:{ ...coverage, includedProjects:projects.length, excludedProjects:tree.length - projects.length },
    projects
  };
}

function createReader(token, fetchImpl = fetch) {
  if (!token) throw new Error('PMX_ACCESS_TOKEN is required; use the existing PMX owner sign-in.');
  const pages = { projects:0, deliverables:0, tasks:0 };
  async function get(resource) {
    const url = new URL(resource, API_URL);
    if (url.origin !== CRM_URL || !url.pathname.startsWith('/api/data/v9.2/')) {
      throw new Error('PMX pagination attempted to leave the authorized CRM API.');
    }
    const response = await fetchImpl(url.href, {
      method:'GET',
      headers:{
        Authorization:`Bearer ${token}`,
        Accept:'application/json',
        Prefer:'odata.include-annotations="*",odata.maxpagesize=50',
        'OData-Version':'4.0',
        'OData-MaxVersion':'4.0'
      },
      signal:AbortSignal.timeout(60000)
    });
    if (!response.ok) throw new Error(`PMX read failed: HTTP ${response.status} (${url.pathname}).`);
    return response.json();
  }
  async function collection(resource, idField, kind) {
    const seenPages = new Set();
    const seenIds = new Set();
    const rows = [];
    let next = resource;
    let expected;
    while (next) {
      const absolute = new URL(next, API_URL).href;
      if (seenPages.has(absolute)) throw new Error('PMX returned a pagination loop.');
      seenPages.add(absolute);
      const data = await get(absolute);
      if (!Array.isArray(data.value)) throw new Error('PMX returned an invalid collection.');
      if (expected === undefined) {
        expected = data['@odata.count'];
        if (!Number.isSafeInteger(expected) || expected < 0) throw new Error('PMX omitted the collection count.');
      }
      if (kind) pages[kind]++;
      for (const row of data.value) {
        const id = guid(row[idField]);
        if (seenIds.has(id.toLowerCase())) throw new Error('PMX returned a duplicate record across pages.');
        seenIds.add(id.toLowerCase());
        rows.push(row);
      }
      next = data['@odata.nextLink'];
    }
    if (rows.length !== expected) throw new Error(`Incomplete PMX collection: expected ${expected}, read ${rows.length}.`);
    return rows;
  }
  return { get, collection, pages };
}

async function refreshSnapshot(token, fetchImpl, { onProgress = () => {} } = {}) {
  const startedAt = new Date().toISOString();
  const reader = createReader(token, fetchImpl);
  const claims = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8'));
  if (String(claims.upn || claims.preferred_username).toLowerCase() !== 'chenxideng@microsoft.com' || !claims.oid) {
    throw new Error('The authenticated PMX user does not match this portal owner.');
  }
  const identity = await reader.get('WhoAmI');
  const userId = guid(identity.UserId);
  const user = await reader.get(`systemusers(${userId})?$select=fullname,internalemailaddress,azureactivedirectoryobjectid`);
  if (String(user.azureactivedirectoryobjectid).toLowerCase() !== String(claims.oid).toLowerCase()) {
    throw new Error('The authenticated PMX user does not match this portal owner.');
  }
  const projectQuery = `gps_projects?$filter=_ownerid_value eq ${userId}&$count=true&$orderby=modifiedon desc`;
  const projects = await reader.collection(projectQuery, 'gps_projectid', 'projects');
  onProgress({ phase:'reading', completed:0, total:projects.length });
  let cursor = 0;
  let projectsRead = 0;
  let deliverablesRead = 0;
  let tasksRead = 0;
  await Promise.all(Array.from({ length:Math.min(6, projects.length) }, async () => {
    while (cursor < projects.length) {
      const project = projects[cursor++];
      project.deliverables = await reader.collection(
        `gps_deliverableses?$filter=_gps_project_value eq ${guid(project.gps_projectid)}&$count=true&$orderby=createdon desc`,
        'gps_deliverablesid', 'deliverables'
      );
      deliverablesRead += project.deliverables.length;
      for (const deliverable of project.deliverables) {
        deliverable.tasks = await reader.collection(
          `gps_tasks?$filter=_gps_deliverable_value eq ${guid(deliverable.gps_deliverablesid)}&$count=true&$orderby=gps_duedate desc`,
          'gps_taskid', 'tasks'
        );
        tasksRead += deliverable.tasks.length;
      }
      onProgress({ phase:'reading', completed:++projectsRead, total:projects.length });
    }
  }));
  const finalProjects = await reader.collection(
    `${projectQuery}&$select=gps_projectid,modifiedon`, 'gps_projectid'
  );
  const versions = new Map(finalProjects.map((record) => [record.gps_projectid, record.modifiedon]));
  if (versions.size !== projects.length || projects.some((record) => versions.get(record.gps_projectid) !== record.modifiedon)) {
    throw new Error('PMX projects changed during the refresh; rerun before publishing.');
  }
  return buildSnapshot(projects, user.fullname, {
    complete:true,
    startedAt,
    completedAt:new Date().toISOString(),
    sourceProjects:projects.length,
    sourceDeliverables:deliverablesRead,
    sourceTasks:tasksRead,
    pages:reader.pages
  });
}

if (require.main === module) {
  (async () => {
    const output = path.resolve(process.argv[2] || path.join(__dirname, 'pmx-projects.json'));
    const snapshot = await refreshSnapshot(process.env.PMX_ACCESS_TOKEN);
    await fs.mkdir(path.dirname(output), { recursive:true });
    const temporary = `${output}.refresh-${process.pid}.tmp`;
    try {
      await fs.writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { flag:'wx', mode:0o600 });
      await fs.rename(temporary, output);
    } finally {
      await fs.rm(temporary, { force:true });
    }
    console.log(JSON.stringify({ generatedAt:snapshot.generatedAt, coverage:snapshot.coverage }));
  })().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { buildSnapshot, createReader, refreshSnapshot, sourceStatus:status, sourceFields };
