const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const assert = require('node:assert/strict');

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const snapshots = ['pmx-projects.json', 'portal-fte-snapshot.json', 'synnex-2t-fte-snapshot.json'];
const preservedFields = ['fte_json', 'fte_sync_status', 'fte_sync_error', 'fte_synced_at', 'updated_by_email', 'updated_at'];

function verifyReportPublication(report, bytes, mtimeMs, started) {
  assert.ok(report.preserve === undefined || typeof report.preserve === 'boolean',
    'Report preservation must be an explicit boolean.');
  assert.match(report.sha256, /^[a-f0-9]{64}$/i);
  assert.equal(hash(bytes), report.sha256.toLowerCase(), 'Partner report differs from the supplied Scout file.');
  if (report.preserve === true) {
    assert.match(report.previousSha256, /^[a-f0-9]{64}$/i,
      'A retained partner report requires its trusted baseline hash.');
    assert.equal(report.sha256.toLowerCase(), report.previousSha256.toLowerCase(),
      'A retained partner report differs from its pre-sync baseline.');
    assert.ok(Number.isFinite(report.previousMtimeMs),
      'A retained partner report requires its trusted baseline timestamp.');
    assert.equal(mtimeMs, report.previousMtimeMs, 'A retained partner report timestamp changed.');
  } else {
    assert.ok(mtimeMs >= started, 'Partner report was not published in this run.');
  }
}

async function verify(args) {
  const [directory, startedAt, manifestFile] = args;
  const baseline = args.length === 2 && startedAt === '--baseline';
  assert.ok(directory && path.isAbsolute(directory), 'Supply the existing absolute VM application directory.');
  assert.ok(baseline || (args.length === 3 && Number.isFinite(Date.parse(startedAt))),
    'Usage: node verify-live-data.cjs <appDirectory> <--baseline | startedAt manifestFile>');
  assert.ok(baseline || (manifestFile && path.isAbsolute(manifestFile)), 'Supply an absolute private manifest path.');
  const app = path.resolve(directory);
  const read = file => fs.readFileSync(path.join(app, file));
  const sourceHashes = Object.fromEntries(snapshots.map(file => [file, hash(read(file))]));
  const codeHashes = Object.fromEntries(['server.js', 'home.html', 'pmx-reconciliation.js', 'spdasp-status.html'].map(file => [file, hash(read(file))]));
  const runtimePath = path.join(app, 'server.js');
  const source = read('server.js').toString('utf8');
  const startup = source.lastIndexOf('\ninitializeDatabase()');
  assert.ok(startup > 0, 'Unknown server startup layout; do not execute migrations for verification.');
  process.chdir(app);
  const runtime = new Module(runtimePath);
  runtime.filename = runtimePath;
  runtime.paths = Module._nodeModulePaths(app);
  runtime._compile(source.slice(0, startup)
    + '\nmodule.exports={pool,getAdminOfferSummaryData,getStoredPioneerInnovationRows,fy27PmxProjectFields,readPortalFteSnapshot,isReportableFy27PmxProject,spdAspReportFiles};', runtimePath);
  const {
    pool, getAdminOfferSummaryData, getStoredPioneerInnovationRows,
    fy27PmxProjectFields, readPortalFteSnapshot, isReportableFy27PmxProject, spdAspReportFiles
  } = runtime.exports;
  try {
    const [statusRows] = await pool.execute('SELECT * FROM disti_2t_partner_statuses ORDER BY distributor, mpn_id');
    const distributor = process.env.SYNNEX_2T_DISTRIBUTOR || 'Synnex HK';
    const unrelated = statusRows.map(row => Object.fromEntries(Object.entries(row)
      .filter(([key]) => row.distributor !== distributor || !preservedFields.includes(key))));
    const unrelatedStatusFieldsSha256 = hash(JSON.stringify(unrelated));
    const data = Object.fromEntries(snapshots.map(file => [file, JSON.parse(read(file))]));
    const timestamps = Object.fromEntries(snapshots.map(file => [file, data[file].generatedAt || data[file].syncedAt]));
    if (baseline) {
      const reportBaseline = [...spdAspReportFiles].map(([partner, file]) => {
        const reportPath = path.join(app, 'spdasp-reports', file);
        const bytes = fs.readFileSync(reportPath);
        const partnerOneId = bytes.toString('utf8').match(/Partner One ID:\s*(\d+)/)?.[1];
        assert.ok(partnerOneId, 'Existing partner report identity is missing.');
        return { partner, file, partnerOneId, sha256: hash(bytes),
          mtimeMs: fs.statSync(reportPath).mtimeMs };
      });
      return { baseline: true, capturedAt: new Date().toISOString(), sourceHashes, codeHashes,
        timestamps, unrelatedStatusFieldsSha256, reportBaseline };
    }

    const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestFile), 'utf8'));
    const started = Date.parse(startedAt);
    for (const file of snapshots) {
      assert.match(manifest[file], /^[a-f0-9]{64}$/i, `Missing trusted publication hash for ${file}.`);
      assert.equal(sourceHashes[file], manifest[file].toLowerCase(), `${file} differs from its published source payload.`);
      const timestamp = Date.parse(timestamps[file]);
      assert.ok(Number.isFinite(timestamp) && timestamp >= started, `${file} was not refreshed in this run.`);
      const age = Date.now() - timestamp;
      assert.ok(age >= -60000 && age < 45 * 60000, `${file} is stale or future-dated.`);
    }

    const pmx = data['pmx-projects.json'];
    assert.equal(pmx.readOnly, true);
    assert.equal(pmx.coverage?.complete, true);
    assert.equal(pmx.projects.length, pmx.coverage.includedProjects);
    assert.equal(pmx.coverage.sourceProjects, pmx.coverage.includedProjects + pmx.coverage.excludedProjects);
    assert.equal(new Set(pmx.projects.map(project => project.id)).size, pmx.projects.length);

    const pioneers = await getStoredPioneerInnovationRows();
    const pioneerProjects = pmx.projects.filter(project => /^(?:#\s+)?FY27\b/i.test(project.name.trim())
      && project.projectType.toLowerCase().startsWith('pioneer innovation'));
    let verifiedPioneerFields = 0;
    for (const project of pioneerProjects) {
      const matches = pioneers.filter(row => row.source === 'pmx' && row.pmxProjectId === project.id);
      assert.equal(matches.length, 1, `Expected one website Pioneer row for ${project.id}.`);
      for (const [field, value] of Object.entries(fy27PmxProjectFields(project, pmx.generatedAt))) {
        assert.deepEqual(matches[0][field], value, `Pioneer field ${field} differs from PMX.`);
        verifiedPioneerFields++;
      }
    }
    assert.equal(pioneers.filter(row => row.source === 'pmx').length, pioneerProjects.length);

    const { readNativeProjectBindings, matchBoundPmxProject } = require(path.join(app, 'pmx-native-forms.js'));
    assert.equal(typeof matchBoundPmxProject, 'function', 'Partner-scoped native PMX identity matching is unavailable.');
    const nativePmxBindings = await readNativeProjectBindings(app);
    const reportableProjects = pmx.projects.filter(isReportableFy27PmxProject);
    const offers = await getAdminOfferSummaryData();
    assert.equal(offers.pmx?.generatedAt, pmx.generatedAt, 'Offer Summary is not reporting the current PMX source.');
    assert.ok(Array.isArray(offers.rows) && offers.rows.length > 0, 'No actual offer rows were verified.');
    for (const row of offers.rows) {
      const candidates = nativePmxBindings.has(`${row.partner}\u0000${row.roadmapRecordId}`) ? pmx.projects : reportableProjects;
      const expected = matchBoundPmxProject(candidates, row.partner, row.roadmapRecordId, row.offerName, nativePmxBindings);
      assert.equal(row.pmxMatchState, expected.state, 'Offer PMX identity is inconsistent.');
      assert.equal(row.pmxFound, Boolean(expected.project));
      if (expected.project) {
        assert.equal(row.pmxProjectId, expected.project.id);
        assert.equal(row.projectStatus, expected.project.status);
        assert.equal(row.pmxStartDate, expected.project.startDate);
        assert.equal(row.pmxUrl, expected.project.url);
        assert.equal(row.pmxConversation, expected.project.conversation);
        assert.equal(row.pmxConversationType, expected.project.conversationType);
      } else {
        assert.equal(row.projectStatus, expected.state === 'ambiguous' ? 'Ambiguous PMX match' : 'Not found in PMX');
      }
    }
    const home = read('home.html').toString('utf8');
    const renderStart = home.indexOf('async function renderOfferSummary(');
    const renderEnd = home.indexOf('\nconst SYNNEX_FY27_WORKSTREAMS=', renderStart);
    assert.ok(renderStart >= 0 && renderEnd > renderStart, 'Cannot verify the actual PMX status renderer.');
    const renderer = home.slice(renderStart, renderEnd);
    assert.match(renderer, /offerProgressSection\(rows,/);
    const tableStart = home.indexOf('function offerProgressSection(');
    const tableEnd = home.indexOf('\nfunction bindOfferPmxUpdates(', tableStart);
    assert.ok(tableStart >= 0 && tableEnd > tableStart, 'The actual merged Offer table renderer is unavailable.');
    const table = home.slice(tableStart, tableEnd);
    assert.match(table, /pmxFound:row\.pmxFound/);
    assert.match(table, /pmxCurrentStage:row\.pmxCurrentStage/);
    assert.match(table, /offerPmxEditorUrl\(offer\)/);
    assert.doesNotMatch(table, /reconciliation\.matches|match\?\.project/);

    const portalFte = readPortalFteSnapshot();
    const resellerFte = data['synnex-2t-fte-snapshot.json'];
    const tracked = JSON.parse(read('synnex-2t-resellers.json')).partners;
    const trackedIds = tracked.map(row => String(row.mpnId)).sort();
    assert.equal(new Set(trackedIds).size, trackedIds.length);
    assert.deepEqual(resellerFte.partners.map(row => String(row.mpnId)).sort(), trackedIds);
    assert.equal(resellerFte.partnerStatusFilterApplied, false);
    const databaseByMpn = new Map(statusRows.filter(row => row.distributor === distributor)
      .map(row => [String(row.mpn_id), row]));
    const metricShape = require(path.join(app, 'sync-synnex-2t-fte.js')).fteMetrics({});
    for (const partner of [...portalFte.partners, ...resellerFte.partners]) {
      const matched = (partner.status || partner.fteStatus) === 'Matched';
      if (!matched) {
        assert.ok(['Not found', 'Not found in dashboard'].includes(partner.status || partner.fteStatus));
        assert.equal(partner.fte, null, 'Missing source metrics must never become zero.');
        continue;
      }
      assert.deepEqual(Object.keys(partner.fte).sort(), Object.keys(metricShape).sort());
      let metricCount = 0;
      for (const [group, metrics] of Object.entries(metricShape)) {
        assert.deepEqual(Object.keys(partner.fte[group]).sort(), Object.keys(metrics).sort());
        for (const value of Object.values(partner.fte[group])) {
          assert.ok(value === null || Number.isFinite(value));
          metricCount++;
        }
      }
      assert.equal(metricCount, 19, 'Every matched record must retain all nineteen FTE metrics.');
    }
    for (const partner of resellerFte.partners) {
      const row = databaseByMpn.get(String(partner.mpnId));
      assert.ok(row, `Missing reseller database row for MPN ${partner.mpnId}.`);
      assert.deepEqual(row.fte_json ? JSON.parse(row.fte_json) : null, partner.fte, 'Reseller FTE database metrics are stale.');
      assert.equal(row.fte_sync_status, partner.fteStatus);
      assert.equal(row.fte_sync_error, '');
      assert.equal(new Date(row.fte_synced_at).getTime(), Math.floor(Date.parse(resellerFte.syncedAt) / 1000) * 1000);
    }
    assert.ok(Array.isArray(manifest.spdAspReports), 'Missing the partner report publication manifest.');
    assert.equal(manifest.spdAspReports.length, spdAspReportFiles.size, 'Incomplete partner report coverage.');
    assert.equal(new Set(manifest.spdAspReports.map(report => report.file)).size, spdAspReportFiles.size);
    assert.deepEqual(fs.readdirSync(path.join(app, 'spdasp-reports')).sort(), [...spdAspReportFiles.values()].sort(),
      'Publish only the assigned HTML reports, not internal JSON sidecars or unrelated files.');
    for (const report of manifest.spdAspReports) {
      assert.match(report.file, /^[a-z0-9-]+\.html$/);
      assert.ok([...spdAspReportFiles.values()].includes(report.file), 'Report is not assigned to a partner button.');
      const reportPath = path.join(app, 'spdasp-reports', report.file);
      const bytes = fs.readFileSync(reportPath);
      verifyReportPublication(report, bytes, fs.statSync(reportPath).mtimeMs, started);
      const html = bytes.toString('utf8');
      assert.ok(html.includes(`Partner One ID: ${report.partnerOneId}`), 'Partner report identity differs.');
      assert.ok(html.includes(`Partner: ${report.legalName}`), 'Partner report legal name differs.');
    }
    const reportRouteStart = source.indexOf("app.get('/api/spdasp-report', requirePartnerAccess,");
    const reportRouteEnd = source.indexOf("\napp.get(", reportRouteStart + 1);
    assert.ok(reportRouteStart >= 0 && reportRouteEnd > reportRouteStart);
    const reportRoute = source.slice(reportRouteStart, reportRouteEnd);
    assert.match(reportRoute, /spdAspReportFiles\.get\(req\.portalAccount\.partner\)/);
    assert.doesNotMatch(reportRoute, /req\.query/);
    assert.match(home, /data-open-spdasp/);
    assert.match(home, /location\.assign\('\/spdasp-status'\)/);
    const viewer = read('spdasp-status.html').toString('utf8');
    assert.match(viewer, /fetch\('\/api\/spdasp-report'/);
    assert.match(viewer, /headers\['X-Partner'\]=activePartner/);
    assert.match(viewer, /frame\.srcdoc=report/);
    return {
      ok: true, timestamps, sourceHashes, codeHashes, unrelatedStatusFieldsSha256,
      spdAspReports: {
        verifiedPartnerReports: manifest.spdAspReports.length,
        retainedPartnerReports: manifest.spdAspReports.filter(report => report.preserve === true).length,
        partnerScopedEndpoint: '/api/spdasp-report'
      },
      pmx: {
        sourceProjects: pmx.coverage.sourceProjects,
        includedProjects: pmx.projects.length,
        sourceDeliverables: pmx.coverage.sourceDeliverables,
        sourceTasks: pmx.coverage.sourceTasks,
        pioneerProjects: pioneerProjects.length,
        verifiedPioneerFields,
        offerRows: offers.rows.length,
        matchedOffers: offers.rows.filter(row => row.pmxFound).length,
        ambiguousOffers: offers.rows.filter(row => row.pmxMatchState === 'ambiguous').length,
        unmatchedOffers: offers.rows.filter(row => row.pmxMatchState === 'unmatched').length
      },
      fte: {
        metricCount: 19,
        portalPartners: portalFte.partners.length,
        portalMatched: portalFte.partners.filter(row => row.status === 'Matched').length,
        portalNotFound: portalFte.partners.filter(row => row.status === 'Not found').map(row => row.partner),
        resellerPartners: resellerFte.partners.length,
        resellerMatched: resellerFte.partners.filter(row => row.fteStatus === 'Matched').length,
        verifiedResellerDatabaseRows: resellerFte.partners.length
      }
    };
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  verify(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(`PMX/FTE verification failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { verify, verifyReportPublication };
