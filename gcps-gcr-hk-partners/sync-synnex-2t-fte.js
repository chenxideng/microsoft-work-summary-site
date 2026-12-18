const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_PATH = path.join(__dirname, 'synnex-2t-resellers.json');
const PROSE_PATH = path.join(__dirname, 'synnex-2t-prose-snapshot.json');
const OUTPUT_PATH = path.join(__dirname, 'synnex-2t-fte-snapshot.json');
const CDP_ENDPOINT = process.env.POWERBI_CDP_ENDPOINT || 'http://127.0.0.1:9333/json/list';
const QUERY_URL_PATTERN = /QueryExecutionService\/automatic\/public\/query/i;
const FTE_QUERY_PATTERN = /PartnerOneID_EI|GH300|Hypervelocity Engineering Framework/;

function createCdpClient(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;

  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (request) {
      clearTimeout(request.timer);
      pending.delete(message.id);
      if (message.error) request.reject(new Error(`CDP command failed: ${message.error.message}`));
      else request.resolve(message);
      return;
    }
    listeners.forEach(listener => listener(message));
  });

  const opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  return {
    async send(method, params = {}, timeout = 60000) {
      await opened;
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      socket.close();
    }
  };
}

async function captureFteQuery() {
  const targetsResponse = await fetch(CDP_ENDPOINT);
  if (!targetsResponse.ok) throw new Error(`Unable to connect to Edge CDP (${targetsResponse.status}).`);
  const targets = await targetsResponse.json();
  const page = targets.find(target => target.type === 'page' && target.title.includes('Frontier Transformation Engineer Dashboard'));
  if (!page) throw new Error('Open the authenticated Frontier Transformation Engineer Dashboard in the managed Edge session.');

  const cdp = createCdpClient(page.webSocketDebuggerUrl);
  let request;
  let focusEmulated = false;
  const stopListening = cdp.onEvent(message => {
    if (message.method !== 'Network.requestWillBeSent') return;
    const candidate = message.params.request;
    if (QUERY_URL_PATTERN.test(candidate.url) && FTE_QUERY_PATTERN.test(candidate.postData || '')) request = candidate;
  });

  try {
    await cdp.send('Page.enable');
    await cdp.send('Network.enable', { maxPostDataSize: 10000000 });
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    focusEmulated = true;
    await cdp.send('Page.reload', { ignoreCache: true });
    for (let second = 0; second < 120 && !request; second += 1) {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (!request) throw new Error('The FTE table query was not emitted after the Power BI report reload.');
    return request;
  } finally {
    stopListening();
    try {
      if (focusEmulated) await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    } finally {
      cdp.close();
    }
  }
}

function queryCommand(payload) {
  const command = payload.queries?.[0]?.Query?.Commands?.[0]?.SemanticQueryDataShapeCommand;
  if (!command?.Query?.Select?.[0]?.Column || !command?.Query?.Select?.[1]?.Column) {
    throw new Error('The captured Power BI query does not have the expected projection shape.');
  }
  if (!command.Binding?.DataReduction?.Primary?.Window) {
    throw new Error('The captured Power BI query does not have the expected row window.');
  }
  command.Binding.DataReduction.Primary.Window.Count = 30000;
  return command;
}

function configureQuery(payload, idProperty, nameProperty, filterProperty, values) {
  const query = queryCommand(payload).Query;
  for (const [index, property] of [[0, idProperty], [1, nameProperty]]) {
    query.Select[index].Column.Property = property;
    query.Select[index].Name = `FTE Data.${property}`;
    query.Select[index].NativeReferenceName = property;
  }
  const numericFilter = filterProperty?.includes('ID');
  const regionFilters = (query.Where || []).filter(item => {
    const serialized = JSON.stringify(item);
    return serialized.includes('"Source":"p"')
      && (serialized.includes('"Property":"Region"') || serialized.includes('"Property":"Area"'));
  });
  query.Where = filterProperty ? [{
    Condition: {
      In: {
        Expressions: [{
          Column: {
            Expression: { SourceRef: { Source: 'f' } },
            Property: filterProperty
          }
        }],
        Values: values.map(value => [{
          Literal: {
            Value: numericFilter
              ? `${value}L`
              : `'${String(value).replaceAll("'", "''")}'`
          }
        }])
      }
    }
  }, ...regionFilters] : regionFilters;
  return payload;
}

function configureMappingQuery(payload, names) {
  const query = queryCommand(payload).Query;
  if (!query.From.some(source => source.Entity === 'Disti - Reseller Mapping')) {
    query.From.push({ Name: 'd', Entity: 'Disti - Reseller Mapping', Type: 0 });
  }
  for (const [index, property] of [[0, 'Reseller PartnerOne ID'], [1, 'ResellerPartnerOneName']]) {
    query.Select[index].Column.Expression.SourceRef.Source = 'd';
    query.Select[index].Column.Property = property;
    query.Select[index].Name = `Disti - Reseller Mapping.${property}`;
    query.Select[index].NativeReferenceName = property;
  }
  query.Where = [{
    Condition: {
      In: {
        Expressions: [{
          Column: {
            Expression: { SourceRef: { Source: 'd' } },
            Property: 'ResellerPartnerOneName'
          }
        }],
        Values: names.map(name => [{
          Literal: { Value: `'${String(name).replaceAll("'", "''")}'` }
        }])
      }
    }
  }];
  return payload;
}

async function executeQuery(request, options) {
  const payload = options.mapping
    ? configureMappingQuery(JSON.parse(request.postData), options.values)
    : configureQuery(JSON.parse(request.postData), options.idProperty, options.nameProperty, options.filterProperty, options.values);
  const headers = { ...request.headers };
  for (const name of ['RequestId', 'ActivityId', 'x-ms-root-activity-id', 'x-ms-parent-activity-id']) {
    headers[name] = crypto.randomUUID();
  }
  const response = await fetch(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Power BI query failed (${response.status}): ${text.slice(0, 300)}`);
  let responseBody;
  try {
    responseBody = JSON.parse(text);
  } catch (error) {
    throw new Error(`Power BI returned invalid JSON: ${error.message}`);
  }
  responseDataSet(responseBody);
  return responseBody;
}

function responseDataSet(response) {
  const result = response?.results?.[0]?.result;
  const data = result?.data;
  const dataShapes = data?.dsr?.DataShapes;
  const error = response?.error || response?.results?.[0]?.error || result?.error || data?.error
    || (Array.isArray(dataShapes) && dataShapes.find(shape => shape?.['odata.error'])?.['odata.error']);
  if (error) {
    throw new Error(`Power BI semantic query failed: ${error.message?.value || error.message || error.code || JSON.stringify(error)}`);
  }
  if (!Array.isArray(response?.results) || response.results.length !== 1
    || !Array.isArray(data?.dsr?.DS) || data.dsr.DS.length !== 1) {
    throw new Error('Power BI response is missing the expected single result dataset.');
  }
  const dataSet = data.dsr.DS[0];
  if (dataSet?.IC !== true || (dataSet.RT != null && dataSet.RT.length !== 0)) {
    throw new Error(`Power BI result is incomplete (IC=${String(dataSet?.IC)}, restart tokens=${dataSet?.RT != null && dataSet.RT.length !== 0}). Refusing truncated source data.`);
  }
  if (!Array.isArray(dataSet.PH)
    || dataSet.PH.filter(partition => Array.isArray(partition?.DM1)).length !== 1
    || dataSet.PH.some(partition => !Array.isArray(partition?.DM1)
      && (!Array.isArray(partition?.DM0) || Object.hasOwn(partition, 'DM1')))) {
    throw new Error('Power BI response is missing the expected compact row table (PH/DM1).');
  }
  return dataSet;
}

function decodeRows(response) {
  const dataSet = responseDataSet(response);
  const compactRows = dataSet.PH.find(partition => Array.isArray(partition?.DM1)).DM1;
  const dictionaries = dataSet.ValueDicts || {};
  let schema;
  let previous = [];
  return compactRows.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Power BI compact row is malformed.');
    }
    if (entry.S) schema = entry.S;
    if (!Array.isArray(schema) || schema.length !== 21
      || !['G0', 'G1', ...Array.from({ length: 19 }, (_, index) => `M${index}`)]
        .every(name => schema.filter(column => column?.N === name).length === 1)) {
      throw new Error('Power BI row schema must contain both identity columns and all 19 FTE metrics.');
    }
    const cells = entry.C || [];
    if (!Array.isArray(cells)) throw new Error('Power BI row cells are malformed.');
    const values = [];
    let cellIndex = 0;
    for (let columnIndex = 0; columnIndex < schema.length; columnIndex += 1) {
      let value;
      if (((entry.R || 0) & (1 << columnIndex)) !== 0) {
        if (previous.length !== schema.length) throw new Error('Power BI row repeats a missing previous value.');
        value = previous[columnIndex];
      } else if (((entry['Ø'] || 0) & (1 << columnIndex)) !== 0) {
        value = null;
      } else {
        if (cellIndex >= cells.length) throw new Error('Power BI row has too few cells for its schema.');
        value = cells[cellIndex++];
        const dictionaryName = schema[columnIndex].DN;
        if (dictionaryName) {
          const dictionary = dictionaries[dictionaryName];
          const inlineIdentity = typeof value === 'string' && schema[columnIndex].T === 1
            && ['G0', 'G1'].includes(schema[columnIndex].N);
          if (!Array.isArray(dictionary)
            || (!inlineIdentity && (!Number.isInteger(value) || value < 0 || value >= dictionary.length))) {
            throw new Error('Power BI row contains an invalid dictionary reference.');
          }
          if (!inlineIdentity) value = dictionary[value];
        }
      }
      values.push(value);
    }
    if (cellIndex !== cells.length) throw new Error('Power BI row has too many cells for its schema.');
    previous = values;
    return Object.fromEntries(schema.map((column, index) => [column.N, values[index]]));
  });
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function fteMetrics(row) {
  if (!row) return null;
  return {
    journey: {
      enrollment: numberOrNull(row.M0),
      journeyCompleted: numberOrNull(row.M1),
      journeyConversion: numberOrNull(row.M2),
      inProgress: numberOrNull(row.M3),
      notStarted: numberOrNull(row.M4),
      specializationCompletion: numberOrNull(row.M5)
    },
    m1: {
      gh300: numberOrNull(row.M6),
      ai103: numberOrNull(row.M7),
      ab100: numberOrNull(row.M8),
      completedAny2Certs: numberOrNull(row.M9),
      completed: numberOrNull(row.M10)
    },
    m2: {
      accelerateAgenticAi: numberOrNull(row.M11),
      activateOrganizationalIntelligence: numberOrNull(row.M12),
      buildFrontierFirmProductivity: numberOrNull(row.M13),
      implementAgent365: numberOrNull(row.M14),
      fabricIqDataAgents: numberOrNull(row.M15),
      completed: numberOrNull(row.M16)
    },
    m3: {
      hypervelocityEngineeringFramework: numberOrNull(row.M17),
      completed: numberOrNull(row.M18)
    }
  };
}

function candidateValues(partner, prosePartner) {
  const ids = new Set([partner.mpnId, ...(prosePartner?.globalPartnerIds || [])]);
  for (const candidate of prosePartner?.accountCandidates || []) {
    if (candidate.partnerNetworkId) ids.add(String(candidate.partnerNetworkId));
  }
  const names = new Set([partner.partnerName, prosePartner?.proseCompanyName]);
  for (const candidate of prosePartner?.accountCandidates || []) {
    if (candidate.companyName) names.add(candidate.companyName);
  }
  return {
    ids: [...ids].filter(value => /^\d+$/.test(value)),
    names: [...names].filter(Boolean)
  };
}

function resolveMapping(partner, prosePartner, mappingRows) {
  const names = new Set(candidateValues(partner, prosePartner).names.map(normalizeName));
  const matches = [...new Map(mappingRows
    .filter(row => names.has(normalizeName(row.G1)))
    .map(row => [String(row.G0), row])).values()];
  return {
    row: matches.length === 1 ? matches[0] : null,
    ambiguous: matches.length > 1,
    candidateCount: matches.length
  };
}

function matchPartner(partner, prosePartner, mapping, resultSets) {
  const candidates = candidateValues(partner, prosePartner);
  if (mapping.row) {
    candidates.ids.push(String(mapping.row.G0));
    candidates.names.push(mapping.row.G1);
  }
  for (const resultSet of resultSets) {
    const idMatch = resultSet.rowsById.get(candidates.ids.find(id => resultSet.rowsById.has(id)));
    if (idMatch) return { row: idMatch, matchType: `${resultSet.label}: resolved partner ID` };
  }
  const candidateNames = new Set(candidates.names.map(normalizeName));
  for (const resultSet of resultSets) {
    const matches = resultSet.rows.filter(row => candidateNames.has(normalizeName(row.G1)));
    if (matches.length === 1) return { row: matches[0], matchType: `${resultSet.label}: exact PROSE/company name` };
  }
  return { row: null, matchType: null };
}

async function main() {
  const source = JSON.parse(fs.readFileSync(SOURCE_PATH, 'utf8'));
  const prose = JSON.parse(fs.readFileSync(PROSE_PATH, 'utf8'));
  const proseByMpn = new Map(prose.partners.map(partner => [partner.mpnId, partner]));
  const allCandidates = source.partners.flatMap(partner => candidateValues(partner, proseByMpn.get(partner.mpnId)));
  const names = [...new Set(allCandidates.flatMap(candidate => candidate.names))];
  const request = await captureFteQuery();
  const mappingRows = decodeRows(await executeQuery(request, { mapping: true, values: names }));
  const mappingByMpn = new Map(source.partners.map(partner => [
    partner.mpnId,
    resolveMapping(partner, proseByMpn.get(partner.mpnId), mappingRows)
  ]));
  const ids = [...new Set(source.partners.flatMap(partner => {
    const values = candidateValues(partner, proseByMpn.get(partner.mpnId)).ids;
    const mapping = mappingByMpn.get(partner.mpnId);
    if (mapping.row) values.push(String(mapping.row.G0));
    return values;
  }))];
  const resolvedNames = [...new Set([...names, ...mappingRows.map(row => row.G1).filter(Boolean)])];
  const queryDefinitions = [
    { label: 'Enriched ID', idProperty: 'PartnerOneID_EI', nameProperty: 'PartnerOneName', filterProperty: 'PartnerOneID_EI', values: ids },
    { label: 'Raw ID', idProperty: 'Partner One ID', nameProperty: 'Partner Name', filterProperty: 'Partner One ID', values: ids },
    { label: 'Enriched name', idProperty: 'PartnerOneID_EI', nameProperty: 'PartnerOneName', filterProperty: 'PartnerOneName', values: resolvedNames },
    { label: 'Raw name', idProperty: 'Partner One ID', nameProperty: 'Partner Name', filterProperty: 'Partner Name', values: resolvedNames }
  ];
  const resultSets = [];
  for (const definition of queryDefinitions) {
    const rows = decodeRows(await executeQuery(request, definition));
    resultSets.push({
      label: definition.label,
      rows,
      rowsById: new Map(rows.map(row => [String(row.G0), row]))
    });
  }

  const partners = source.partners.map(partner => {
    const mapping = mappingByMpn.get(partner.mpnId);
    const { row, matchType } = matchPartner(partner, proseByMpn.get(partner.mpnId), mapping, resultSets);
    return {
      partnerName: partner.partnerName,
      mpnId: partner.mpnId,
      fteStatus: row ? 'Matched' : 'Not found in dashboard',
      matchType,
      mappingStatus: mapping.row ? 'Matched' : mapping.ambiguous ? 'Ambiguous' : 'Not found',
      mappingCandidateCount: mapping.candidateCount,
      mappedResellerPartnerOneId: mapping.row ? String(mapping.row.G0) : null,
      mappedResellerPartnerName: mapping.row?.G1 || null,
      powerBiPartnerOneId: row ? String(row.G0) : null,
      powerBiPartnerName: row?.G1 || null,
      fte: fteMetrics(row)
    };
  });

  const snapshot = {
    sourceFile: source.sourceFile,
    syncedAt: new Date().toISOString(),
    resellerMappingsQueried: mappingRows.length,
    powerBiRowsQueried: resultSets.reduce((total, resultSet) => total + resultSet.rows.length, 0),
    powerBiQueryResults: Object.fromEntries(resultSets.map(resultSet => [resultSet.label, resultSet.rows.length])),
    partnerStatusFilterApplied: false,
    partners
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    total: partners.length,
    matched: partners.filter(partner => partner.fteStatus === 'Matched').length,
    notFound: partners.filter(partner => partner.fteStatus !== 'Matched').length,
    powerBiRowsQueried: snapshot.powerBiRowsQueried,
    powerBiQueryResults: snapshot.powerBiQueryResults,
    output: OUTPUT_PATH
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = {
  createCdpClient,
  captureFteQuery,
  configureQuery,
  configureMappingQuery,
  decodeRows,
  executeQuery,
  fteMetrics,
  normalizeName
};
