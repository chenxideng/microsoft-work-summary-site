const fs = require('node:fs');
const path = require('node:path');
const {
  captureFteQuery,
  decodeRows,
  executeQuery,
  fteMetrics,
  normalizeName
} = require('./sync-synnex-2t-fte');

const OUTPUT_PATH = path.join(__dirname, 'portal-fte-snapshot.json');

const PARTNERS = [
  { partner: 'Synnex HK', aliases: ['Synnex Group', 'Synnex HK'] },
  { partner: 'TD-Synnex', aliases: ['TD SYNNEX', 'TD-Synnex', 'Tech Data'] },
  { partner: 'Lenovo', aliases: ['Lenovo', 'Lenovo Software'] },
  { partner: 'Superhub', aliases: ['Superhub', 'Superhub Limited'] },
  { partner: 'HKT', aliases: ['HKT', 'HKT Enterprise Solutions', 'Hong Kong Telecommunications'] },
  { partner: 'Xenus', aliases: ['Xenus'] },
  { partner: 'Leading Edge', aliases: ['Leading Edge'] },
  { partner: 'Eastech', aliases: ['Eastech', 'East Tech'] },
  { partner: 'Multisoft', aliases: ['Multisoft', 'Multisoft Limited', 'Multisoft Ltd.'] },
  { partner: 'ACW', aliases: ['ACW', 'ACW Distribution'] }
];

const DEFINITIONS = [
  { label: 'Enriched', idProperty: 'PartnerOneID_EI', nameProperty: 'PartnerOneName' },
  { label: 'Raw', idProperty: 'Partner One ID', nameProperty: 'Partner Name' }
];

function matchesAlias(name, aliases) {
  const normalized = normalizeName(name);
  return aliases.some(alias => {
    const candidate = normalizeName(alias);
    return normalized === candidate
      || normalized.startsWith(`${candidate} `)
      || normalized.endsWith(` ${candidate}`);
  });
}

function partnerOneId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  return typeof value === 'string' && /^\d+$/.test(value) ? value : null;
}

function identity(row) {
  const id = partnerOneId(row.G0);
  return id === null ? `name:${normalizeName(row.G1)}` : `id:${id}`;
}

function uniqueRows(rows, label) {
  const unique = new Map();
  const metricsByIdentity = new Map();
  for (const row of rows) {
    const key = identity(row);
    const metrics = JSON.stringify(fteMetrics(row));
    if (metricsByIdentity.has(key) && metricsByIdentity.get(key) !== metrics) {
      throw new Error(`Conflicting FTE metrics in ${label} projection for ${key}.`);
    }
    metricsByIdentity.set(key, metrics);
    const rowKey = `${key}|${normalizeName(row.G1)}`;
    if (!unique.has(rowKey)) unique.set(rowKey, row);
  }
  return [...unique.values()].sort((left, right) =>
    `${identity(left)}|${String(left.G1)}`.localeCompare(`${identity(right)}|${String(right.G1)}`));
}

function buildPortalSnapshot(sourceResultSets, syncedAt = new Date().toISOString()) {
  const resultSets = DEFINITIONS.map(definition => {
    const matches = sourceResultSets.filter(resultSet => resultSet.label === definition.label);
    if (matches.length !== 1 || !Array.isArray(matches[0].rows)) {
      throw new Error(`Missing or duplicate ${definition.label} FTE projection.`);
    }
    return { ...definition, rows: uniqueRows(matches[0].rows, definition.label) };
  });
  const canonicalByIdentity = new Map();
  for (const resultSet of resultSets) {
    for (const row of resultSet.rows) {
      const key = identity(row);
      if (!canonicalByIdentity.has(key)) {
        canonicalByIdentity.set(key, { resultSet: resultSet.label, row, definition: resultSet });
      }
    }
  }
  const partners = PARTNERS.map(item => {
    const matches = resultSets.flatMap(resultSet =>
      resultSet.rows
        .filter(row => matchesAlias(row.G1, item.aliases))
        .map(row => ({ resultSet: resultSet.label, row }))
    );
    const uniqueMatches = [...new Set(matches.map(match => identity(match.row)))]
      .sort()
      .map(key => canonicalByIdentity.get(key));
    const resolved = uniqueMatches.length === 1 ? uniqueMatches[0] : null;
    return {
      partner: item.partner,
      status: resolved ? 'Matched' : uniqueMatches.length > 1 ? 'Ambiguous' : 'Not found',
      candidateCount: uniqueMatches.length,
      candidates: uniqueMatches.map(match => ({
        partnerOneId: partnerOneId(match.row.G0),
        partnerOneName: match.row.G1,
        source: match.resultSet
      })),
      partnerOneId: partnerOneId(resolved?.row.G0),
      partnerOneName: resolved?.row.G1 || null,
      source: resolved?.resultSet || null,
      sourceProjection: resolved ? {
        idProperty: resolved.definition.idProperty,
        nameProperty: resolved.definition.nameProperty
      } : null,
      fte: resolved ? fteMetrics(resolved.row) : null
    };
  });

  return {
    source: 'Frontier Transformation Engineer Dashboard - Power BI',
    sourceUrl: 'https://msit.powerbi.com/groups/me/apps/c2db1f3e-d2a7-41a8-918e-51b96dca7015/reports/5cc70900-dc59-4d27-a645-dc2b6ce1be2d/15455eda09412956b3e0',
    syncedAt,
    queryResults: Object.fromEntries(resultSets.map(resultSet => [resultSet.label, resultSet.rows.length])),
    partners
  };
}

async function main() {
  const request = await captureFteQuery();
  const resultSets = [];
  for (const definition of DEFINITIONS) {
    const rows = decodeRows(await executeQuery(request, {
      ...definition,
      filterProperty: null,
      values: []
    }));
    resultSets.push({ ...definition, rows });
  }
  const snapshot = buildPortalSnapshot(resultSets);
  const { partners } = snapshot;
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    total: partners.length,
    matched: partners.filter(partner => partner.status === 'Matched').length,
    ambiguous: partners.filter(partner => partner.status === 'Ambiguous').length,
    notFound: partners.filter(partner => partner.status === 'Not found').length,
    queryResults: snapshot.queryResults,
    output: OUTPUT_PATH
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { buildPortalSnapshot };
