const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
const SECTION_ORDER = [
  'Workspace',
  'Technical Roadmap',
  'Specialization Status',
  'Solution Build',
  'Workshop/Enablement',
  'Resources Center',
  'Admin'
];
const SECTION_COLORS = {
  Workspace:'#0078d4',
  'Technical Roadmap':'#5b5fc7',
  'Specialization Status':'#008575',
  'Solution Build':'#d83b01',
  'Workshop/Enablement':'#ca5010',
  'Resources Center':'#8764b8',
  Admin:'#4f6bed'
};

function parseJson(value, fallback = {}) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value || ''); } catch (_error) { return fallback; }
}

function toIso(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function reportWeekStart(now = new Date()) {
  const hongKong = new Date(now.getTime() + HKT_OFFSET_MS);
  const daysSinceMonday = (hongKong.getUTCDay() + 6) % 7;
  let start = new Date(Date.UTC(
    hongKong.getUTCFullYear(),
    hongKong.getUTCMonth(),
    hongKong.getUTCDate() - daysSinceMonday,
    1, 0, 0
  ));
  if (start > now) start = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000);
  return start;
}

function hktTimestamp(value, includeSeconds = false) {
  const date = new Date(new Date(value).getTime() + HKT_OFFSET_MS);
  const datePart = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  const timePart = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  return `${datePart} ${timePart}${includeSeconds ? `:${String(date.getUTCSeconds()).padStart(2, '0')}` : ''} HKT`;
}

function folderTimestamp(value) {
  return hktTimestamp(value, true).replace(' HKT', '').replace(' ', '_').replaceAll(':', '-');
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function item({ key, partner, section, title, status = 'In progress', detail = '', progress = null, updatedAt = '', createdAt = '', value = {} }) {
  return {
    key:`${partner}|${section}|${key}`,
    partner,
    section,
    title:cleanText(title) || 'Untitled item',
    status:cleanText(status) || 'In progress',
    detail:cleanText(detail),
    progress,
    updatedAt:toIso(updatedAt || createdAt),
    createdAt:toIso(createdAt),
    value
  };
}

function completed(itemValue) {
  if (itemValue.progress && Number(itemValue.progress.total) > 0) {
    return Number(itemValue.progress.current) >= Number(itemValue.progress.total);
  }
  return /complete|completed|achieved|certified|launched|approved|active/i.test(itemValue.status);
}

function signature(itemValue) {
  return JSON.stringify({
    status:itemValue.status,
    detail:itemValue.detail,
    progress:itemValue.progress,
    value:itemValue.value
  });
}

function roadmapItems(partner, row) {
  if (!row) return [];
  const plan = parseJson(row.plan_json);
  const groups = [
    ['specialization', plan?.specialization?.rows, 'Specialization plan'],
    ['priority', plan?.skilling?.priorities, 'Conversation priority'],
    ['schedule', plan?.skilling?.schedule, 'Skilling schedule'],
    ['offering', plan?.offerings, 'Partner offering']
  ];
  return groups.flatMap(([type, rows, label]) => (Array.isArray(rows) ? rows : []).map((entry, index) => {
    const title = entry.name || entry.initiative || entry.offeringName || entry.conversationPriority || entry.conversations || `${label} ${index + 1}`;
    const status = entry.status || (entry.completed ? 'Completed' : 'Updated');
    const detail = [entry.solutionArea, entry.owner && `Owner: ${entry.owner}`, entry.timing && `Timing: ${entry.timing}`, entry.launchDate && `Launch: ${entry.launchDate}`, entry.outcome].filter(Boolean).join(' | ');
    return item({
      key:`roadmap-${type}-${entry.recordId || index}`,
      partner,
      section:'Technical Roadmap',
      title,
      status,
      detail,
      updatedAt:row.updated_at,
      value:entry
    });
  }));
}

async function collectPartnerItems(pool, partner) {
  const [
    [users], [registrations], [roadmaps], [roadmapLogs], [specializations], [specializationPlans],
    [progressUpdates], [engineers], [dp600], [solutions], [solutionRemarks], [workshops],
    [workshopRemarks], [workshopPhotos]
  ] = await Promise.all([
    pool.execute('SELECT * FROM local_users WHERE partner = ? OR partners_json LIKE ? ORDER BY id', [partner, `%"${partner}"%`]),
    pool.execute('SELECT * FROM partner_registrations WHERE partner = ? OR partners_json LIKE ? ORDER BY oid', [partner, `%"${partner}"%`]),
    pool.execute('SELECT * FROM technical_roadmap_plans WHERE partner = ?', [partner]),
    pool.execute('SELECT * FROM technical_roadmap_logs WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM specialization_statuses WHERE partner = ? ORDER BY specialization_key', [partner]),
    pool.execute('SELECT * FROM specialization_plan_statuses WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM specialization_progress_updates WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM frontier_engineers WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM dp600_certifications WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM solution_build_offerings WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM solution_build_remarks WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM marketing_events WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM marketing_event_remarks WHERE partner = ? ORDER BY id', [partner]),
    pool.execute('SELECT * FROM marketing_event_photos WHERE partner = ? ORDER BY id', [partner])
  ]);

  const result = [];
  [...users, ...registrations].forEach((row) => {
    const name = row.name || row.email || 'Portal user';
    result.push(item({
      key:`workspace-user-${row.id || row.oid || row.email}`,
      partner,
      section:'Workspace',
      title:name,
      status:row.status === 'active' ? 'Active' : row.status || 'Registered',
      detail:[row.company, row.email, row.last_login_at && `Last login: ${hktTimestamp(row.last_login_at)}`].filter(Boolean).join(' | '),
      updatedAt:row.updated_at || row.last_login_at || row.created_at,
      createdAt:row.created_at,
      value:{ status:row.status, role:row.role, lastLoginAt:toIso(row.last_login_at) }
    }));
  });
  result.push(...roadmapItems(partner, roadmaps[0]));
  roadmapLogs.forEach((row) => {
    const changes = parseJson(row.changes_json, []);
    result.push(item({
      key:`roadmap-log-${row.id}`,
      partner,
      section:'Technical Roadmap',
      title:'Technical Roadmap update',
      status:'Updated',
      detail:(Array.isArray(changes) ? changes : []).slice(0, 6).map((change) => `${change.path || 'Field'}: ${cleanText(change.before) || '(blank)'} -> ${cleanText(change.after) || '(blank)'}`).join(' | '),
      updatedAt:row.created_at,
      createdAt:row.created_at,
      value:{ changes }
    }));
  });
  specializations.forEach((row) => {
    const isAchieved = Boolean(row.is_achieved);
    const isQualified = Boolean(row.is_qualified);
    result.push(item({
      key:`specialization-${row.specialization_key}`,
      partner,
      section:'Specialization Status',
      title:row.specialization_key,
      status:isAchieved ? 'Achieved' : isQualified ? 'Qualified' : 'In progress',
      detail:[row.audit_date && `Audit: ${row.audit_date}`, row.achieved_date && `Achieved: ${row.achieved_date}`, row.notes].filter(Boolean).join(' | '),
      progress:{ current:isAchieved ? 2 : isQualified ? 1 : 0, total:2 },
      updatedAt:row.updated_at,
      value:{ isQualified, isAchieved, auditDate:row.audit_date, achievedDate:row.achieved_date, notes:row.notes }
    }));
  });
  specializationPlans.forEach((row) => {
    const checks = ['sdp_met', 'performance_met', 'certification_met', 'audit_completed'];
    const current = checks.filter((key) => Boolean(row[key])).length;
    result.push(item({
      key:`specialization-plan-${row.roadmap_record_id || row.id}`,
      partner,
      section:'Specialization Status',
      title:`${row.specialization_name || row.solution_area || 'Specialization'} readiness plan`,
      status:current === checks.length ? 'Completed' : 'In progress',
      detail:row.notes,
      progress:{ current, total:checks.length },
      updatedAt:row.updated_at,
      value:Object.fromEntries(checks.map((key) => [key, Boolean(row[key])]))
    }));
  });
  progressUpdates.forEach((row) => result.push(item({
    key:`specialization-update-${row.id}`,
    partner,
    section:'Specialization Status',
    title:`${row.section_key || row.specialization_key} progress update`,
    status:'Updated',
    detail:row.content,
    updatedAt:row.created_at,
    createdAt:row.created_at,
    value:{ content:row.content }
  })));
  engineers.forEach((row) => {
    const fields = ['cert_gh300', 'cert_ai103', 'cert_ab100', 'project_microsoft_iq', 'project_work_iq', 'project_agentic_ai', 'project_fabric_iq', 'project_agent365', 'dp600_certified', 'hve_assessment'];
    const current = fields.filter((key) => Boolean(row[key])).length;
    result.push(item({
      key:`engineer-${row.id}`,
      partner,
      section:'Specialization Status',
      title:row.full_name || row.email || 'Frontier Transformation Engineer',
      status:current === fields.length ? 'Completed' : 'In progress',
      detail:`${current}/${fields.length} qualification requirements complete`,
      progress:{ current, total:fields.length },
      updatedAt:row.updated_at,
      value:Object.fromEntries(fields.map((key) => [key, Boolean(row[key])]))
    }));
  });
  dp600.forEach((row) => result.push(item({
    key:`dp600-${row.id}`,
    partner,
    section:'Specialization Status',
    title:row.full_name || row.email || 'DP-600 candidate',
    status:row.is_certified ? 'Certified' : 'In progress',
    detail:row.email,
    progress:{ current:row.is_certified ? 1 : 0, total:1 },
    updatedAt:row.updated_at,
    value:{ isCertified:Boolean(row.is_certified) }
  })));
  const solutionRemarkCounts = new Map();
  solutionRemarks.forEach((row) => solutionRemarkCounts.set(row.roadmap_record_id, (solutionRemarkCounts.get(row.roadmap_record_id) || 0) + 1));
  solutions.forEach((row) => {
    const progress = parseJson(row.progress_json, { completed:{} });
    const completedStages = Object.values(progress.completed || {}).filter(Boolean).length;
    result.push(item({
      key:`solution-${row.roadmap_record_id}`,
      partner,
      section:'Solution Build',
      title:row.offering_name || 'Unnamed offering',
      status:completedStages >= 11 ? 'Completed' : 'In progress',
      detail:[`${completedStages}/11 milestones complete`, `${solutionRemarkCounts.get(row.roadmap_record_id) || 0} remarks`, row.highlights].filter(Boolean).join(' | '),
      progress:{ current:completedStages, total:11 },
      updatedAt:row.updated_at,
      createdAt:row.created_at,
      value:{ completed:progress.completed || {}, highlights:row.highlights, pioneerInnovation:row.pioneer_innovation, commitToBuild:row.commit_to_build, buildToConsume:row.build_to_consume }
    }));
  });
  solutionRemarks.forEach((row) => result.push(item({
    key:`solution-remark-${row.id}`,
    partner,
    section:'Solution Build',
    title:'Solution Build progress remark',
    status:'Updated',
    detail:row.content,
    updatedAt:row.created_at,
    createdAt:row.created_at,
    value:{ content:row.content }
  })));
  const remarkCounts = new Map();
  const photoCounts = new Map();
  workshopRemarks.forEach((row) => remarkCounts.set(Number(row.event_id), (remarkCounts.get(Number(row.event_id)) || 0) + 1));
  workshopPhotos.forEach((row) => photoCounts.set(Number(row.event_id), (photoCounts.get(Number(row.event_id)) || 0) + 1));
  workshops.forEach((row) => {
    const metrics = {
      registrations:Number(row.registration_count || 0),
      attendees:Number(row.attendee_count || 0),
      conversions:Number(row.pipeline_conversion_count || 0),
      winCases:Number(row.win_case_count || 0)
    };
    const hasOutcome = metrics.attendees > 0 || metrics.conversions > 0 || metrics.winCases > 0;
    result.push(item({
      key:`workshop-${row.id}`,
      partner,
      section:'Workshop/Enablement',
      title:row.event_title || 'Workshop/Enablement activity',
      status:hasOutcome ? 'Updated outcomes' : 'Planned',
      detail:[row.event_at && `Event: ${hktTimestamp(row.event_at)}`, `${metrics.registrations} registrations`, `${metrics.attendees} attendees`, `${metrics.conversions} conversions`, `${metrics.winCases} win cases`, `${remarkCounts.get(Number(row.id)) || 0} remarks`, `${photoCounts.get(Number(row.id)) || 0} photos`].filter(Boolean).join(' | '),
      updatedAt:row.updated_at,
      createdAt:row.created_at,
      value:{ purpose:row.purpose, metrics, remarks:remarkCounts.get(Number(row.id)) || 0, photos:photoCounts.get(Number(row.id)) || 0 }
    }));
  });
  workshopRemarks.forEach((row) => result.push(item({
    key:`workshop-remark-${row.id}`,
    partner,
    section:'Workshop/Enablement',
    title:'Workshop progress remark',
    status:'Updated',
    detail:row.content,
    updatedAt:row.created_at,
    createdAt:row.created_at,
    value:{ content:row.content }
  })));
  return result.filter((entry) => entry.title && (entry.detail || entry.progress || entry.status));
}

async function collectGlobalItems(pool) {
  const [[[resources]], [[cadence]], [accessEvents]] = await Promise.all([
    pool.execute('SELECT JSON_ARRAYAGG(JSON_OBJECT("id",id,"title",title,"description",description,"updatedAt",updated_at,"createdAt",created_at)) resources FROM resource_decks WHERE partner = ?', ['__global__']),
    pool.execute('SELECT schedule_json, updated_at, updated_by_email FROM tech_cadence_schedules WHERE id = 1'),
    pool.execute('SELECT * FROM portal_access_events ORDER BY id DESC LIMIT 1000')
  ]);
  const result = [];
  const resourceRows = parseJson(resources?.resources, []);
  (Array.isArray(resourceRows) ? resourceRows : []).forEach((row) => result.push(item({
    key:`resource-${row.id}`,
    partner:'All Partners',
    section:'Resources Center',
    title:row.title || 'Shared resource',
    status:'Published',
    detail:row.description,
    updatedAt:row.updatedAt,
    createdAt:row.createdAt,
    value:row
  })));
  if (cadence) {
    const schedule = parseJson(cadence.schedule_json, { weeks:[], eventCalendar:{ events:[] } });
    const entries = [
      ...(schedule.weeks || []).flatMap((week) => Object.values(week.cells || {}).filter((cell) => cleanText(cell?.text))),
      ...(schedule.eventCalendar?.events || [])
    ];
    result.push(item({
      key:'admin-calendar',
      partner:'All Partners',
      section:'Admin',
      title:'Admin cadence and event calendar',
      status:'Updated',
      detail:`${entries.length} configured calendar entries`,
      progress:{ current:entries.length, total:Math.max(entries.length, 1) },
      updatedAt:cadence.updated_at,
      value:{ entries }
    }));
  }
  accessEvents.forEach((row) => result.push(item({
    key:`access-${row.id}`,
    partner:row.partner || 'All Partners',
    section:'Workspace',
    title:`Portal ${cleanText(row.event_type).replaceAll('_', ' ')}`,
    status:row.success ? 'Completed' : 'Attention required',
    detail:[row.email, row.page_path, row.failure_reason].filter(Boolean).join(' | '),
    updatedAt:row.created_at,
    createdAt:row.created_at,
    value:{ eventType:row.event_type, success:Boolean(row.success), pagePath:row.page_path }
  })));
  return result;
}

async function collectReportState(pool, partners, includeGlobal = true) {
  const partnerItems = (await Promise.all(partners.map((partner) => collectPartnerItems(pool, partner)))).flat();
  return includeGlobal ? [...partnerItems, ...await collectGlobalItems(pool)] : partnerItems;
}

function changedItems(current, baseline, periodStart) {
  const baselineMap = new Map((baseline || []).map((entry) => [entry.key, entry]));
  const threshold = periodStart.getTime();
  return current.flatMap((entry) => {
    const previous = baselineMap.get(entry.key);
    if (previous && signature(previous) === signature(entry)) return [];
    if (!previous && (!entry.updatedAt || new Date(entry.updatedAt).getTime() < threshold)) return [];
    const changeType = !previous ? (completed(entry) ? 'Completed' : 'New')
      : !completed(previous) && completed(entry) ? 'Completed' : 'Updated';
    return [{ ...entry, changeType, previous:previous ? { status:previous.status, detail:previous.detail, progress:previous.progress } : null }];
  });
}

async function initializeReporting(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS admin_report_snapshots (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      baseline_at DATETIME NOT NULL,
      partner_scope VARCHAR(100) NOT NULL,
      state_json LONGTEXT NOT NULL,
      captured_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_report_snapshot (baseline_at, partner_scope)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS admin_reports (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      partner_scope VARCHAR(100) NOT NULL,
      period_start DATETIME NOT NULL,
      baseline_mode ENUM('snapshot','timestamp') NOT NULL DEFAULT 'timestamp',
      directory_name VARCHAR(100) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      original_name VARCHAR(255) NOT NULL,
      summary_json LONGTEXT NOT NULL,
      generated_by_email VARCHAR(320) NOT NULL DEFAULT '',
      generated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_admin_reports_generated (generated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

async function captureWeeklyBaseline(pool, partners, baselineAt = reportWeekStart()) {
  const state = await collectReportState(pool, partners, true);
  await pool.execute(
    `INSERT INTO admin_report_snapshots (baseline_at, partner_scope, state_json)
     VALUES (?, 'all', ?) ON DUPLICATE KEY UPDATE state_json = state_json`,
    [baselineAt, JSON.stringify(state)]
  );
  return state;
}

function scheduleWeeklyBaselines(pool, partners) {
  const schedule = () => {
    const now = new Date();
    let next = reportWeekStart(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));
    while (next <= now) next = new Date(next.getTime() + 7 * 24 * 60 * 60 * 1000);
    const timer = setTimeout(async () => {
      try { await captureWeeklyBaseline(pool, partners, next); }
      catch (error) { console.error('Weekly report baseline failed:', error); }
      schedule();
    }, next.getTime() - now.getTime());
    timer.unref();
  };
  schedule();
}

function drawBarChart(doc, title, rows, colorFor) {
  if (!rows.length) return;
  const width = 470;
  const max = Math.max(...rows.map((row) => row.value), 1);
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#16324a').text(title);
  doc.moveDown(0.5);
  rows.forEach((row) => {
    const y = doc.y;
    doc.font('Helvetica').fontSize(8).fillColor('#334e68').text(row.label, 72, y + 2, { width:130, ellipsis:true });
    doc.roundedRect(205, y, width - 150, 12, 2).fill('#e7eef5');
    doc.roundedRect(205, y, Math.max(4, (width - 150) * row.value / max), 12, 2).fill(colorFor(row));
    doc.font('Helvetica-Bold').fillColor('#16324a').text(String(row.value), 530, y + 2, { width:30, align:'right' });
    doc.y = y + 19;
  });
  doc.moveDown(0.5);
}

function ensureSpace(doc, height = 90) {
  if (doc.y + height > 735) doc.addPage();
}

async function writePdf(filePath, report) {
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size:'A4', margins:{ top:54, right:54, bottom:54, left:54 }, info:{ Title:report.title, Author:'Partner Frontier Transformation' } });
    const output = fs.createWriteStream(filePath);
    doc.pipe(output);
    output.on('finish', resolve);
    output.on('error', reject);
    doc.on('error', reject);

    doc.rect(0, 0, 595, 842).fill('#f7fafc');
    doc.rect(0, 0, 595, 18).fill('#0067b8');
    doc.fillColor('#0067b8').font('Helvetica-Bold').fontSize(10).text('PARTNER FRONTIER TRANSFORMATION', 54, 72);
    doc.fillColor('#16324a').fontSize(29).text('Weekly Progress Report', 54, 108, { width:470 });
    doc.font('Helvetica').fontSize(13).fillColor('#526579').text(report.scopeLabel, 54, 154);
    doc.moveTo(54, 190).lineTo(541, 190).strokeColor('#b8cfe4').lineWidth(1).stroke();
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#526579').text('REPORTING WINDOW', 54, 218);
    doc.font('Helvetica').fontSize(16).fillColor('#16324a').text(`${hktTimestamp(report.periodStart)} to ${hktTimestamp(report.generatedAt)}`, 54, 238, { width:470 });
    doc.fontSize(10).fillColor('#526579').text(`Generated ${hktTimestamp(report.generatedAt, true)} | ${report.changeCount} material progress changes`, 54, 276);
    doc.roundedRect(54, 330, 487, 92, 6).fill(report.baselineMode === 'snapshot' ? '#e9f7ef' : '#fff4ce');
    doc.font('Helvetica-Bold').fontSize(11).fillColor(report.baselineMode === 'snapshot' ? '#107c10' : '#8a6100').text(report.baselineMode === 'snapshot' ? 'VERIFIED WEEKLY BASELINE' : 'INITIAL BASELINE RECONSTRUCTION', 72, 352);
    doc.font('Helvetica').fontSize(10).fillColor('#334e68').text(report.baselineNote, 72, 374, { width:450, lineGap:3 });
    doc.fontSize(9).fillColor('#697786').text(`Prepared for executive review | Generated by ${report.generatedBy}`, 54, 760);

    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#16324a').text('Executive Summary');
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(10).fillColor('#526579').text(report.executiveSummary, { lineGap:4 });
    doc.moveDown(1.2);
    const cards = [
      ['TOTAL CHANGES', report.changeCount, '#0067b8'],
      ['COMPLETED', report.completedCount, '#107c10'],
      ['UPDATED', report.updatedCount, '#5b5fc7'],
      ['NEW', report.newCount, '#d83b01']
    ];
    const cardsY = doc.y;
    cards.forEach(([label, value, color], index) => {
      const x = 54 + index * 123;
      doc.roundedRect(x, cardsY, 112, 58, 5).fill('#f2f6fa');
      doc.font('Helvetica-Bold').fontSize(18).fillColor(color).text(String(value), x + 10, cardsY + 10, { width:92 });
      doc.fontSize(7).fillColor('#526579').text(label, x + 10, cardsY + 35, { width:92 });
    });
    doc.y = cardsY + 78;
    drawBarChart(doc, 'Progress changes by portal page', report.sectionCounts.map(([label, value]) => ({ label, value })), (row) => SECTION_COLORS[row.label] || '#0067b8');
    ensureSpace(doc, 160);
    drawBarChart(doc, 'Progress changes by Partner', report.partnerCounts.slice(0, 10).map(([label, value]) => ({ label, value })), () => '#0078d4');

    SECTION_ORDER.forEach((section) => {
      const entries = report.changes.filter((entry) => entry.section === section);
      if (!entries.length) return;
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(18).fillColor(SECTION_COLORS[section] || '#16324a').text(section);
      doc.font('Helvetica').fontSize(9).fillColor('#697786').text(`${entries.length} reportable progress change${entries.length === 1 ? '' : 's'}`);
      doc.moveDown(0.8);
      entries.forEach((entry) => {
        ensureSpace(doc, 92);
        const y = doc.y;
        const badgeColor = entry.changeType === 'Completed' ? '#107c10' : entry.changeType === 'New' ? '#d83b01' : '#5b5fc7';
        doc.roundedRect(54, y, 487, 1, 1).fill('#d7e3ed');
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#16324a').text(entry.title, 54, y + 12, { width:345 });
        doc.roundedRect(425, y + 9, 116, 20, 4).fill(badgeColor);
        doc.font('Helvetica-Bold').fontSize(7).fillColor('#ffffff').text(entry.changeType.toUpperCase(), 433, y + 16, { width:100, align:'center' });
        doc.font('Helvetica').fontSize(8).fillColor('#526579').text(`${entry.partner} | ${entry.status}${entry.updatedAt ? ` | ${hktTimestamp(entry.updatedAt)}` : ''}`, 54, y + 31, { width:470 });
        let detail = entry.detail || 'Current progress was updated.';
        if (entry.previous) detail = `Previous: ${entry.previous.status}${entry.previous.detail ? ` - ${entry.previous.detail}` : ''}\nCurrent: ${entry.status}${entry.detail ? ` - ${entry.detail}` : ''}`;
        doc.fontSize(9).fillColor('#334e68').text(detail, 54, y + 47, { width:487, lineGap:2 });
        doc.y = Math.max(doc.y + 15, y + 92);
      });
    });

    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#16324a').text('Methodology and Scope');
    doc.moveDown(0.8);
    doc.font('Helvetica').fontSize(10).fillColor('#334e68').text(
      'This report covers progress-bearing records across Workspace, Technical Roadmap, Specialization Status, Solution Build, Workshop/Enablement, Resources Center, and Admin scheduling/access activity. Records without a new, changed, updated, or completed state in the reporting window are intentionally excluded. Completion is determined from explicit status fields or milestone progress. All timestamps are shown in Hong Kong Time (HKT).',
      { lineGap:5 }
    );
    doc.moveDown(1);
    doc.font('Helvetica-Bold').text('Baseline method');
    doc.font('Helvetica').text(report.baselineNote, { lineGap:4 });
    doc.end();
  });
}

async function generateReport(pool, { partners, scope, generatedBy, reportRoot }) {
  const generatedAt = new Date();
  const periodStart = reportWeekStart(generatedAt);
  const [snapshotRows] = await pool.execute(
    `SELECT state_json AS stateJson, captured_at AS capturedAt FROM admin_report_snapshots
     WHERE baseline_at = ? AND partner_scope = 'all' LIMIT 1`,
    [periodStart]
  );
  const snapshot = snapshotRows[0] ? parseJson(snapshotRows[0].stateJson, []) : null;
  const baselineMode = snapshot ? 'snapshot' : 'timestamp';
  const current = await collectReportState(pool, partners, true);
  const filteredSnapshot = snapshot?.filter((entry) => partners.includes(entry.partner) || entry.partner === 'All Partners');
  const changes = changedItems(current, filteredSnapshot, periodStart)
    .sort((left, right) => SECTION_ORDER.indexOf(left.section) - SECTION_ORDER.indexOf(right.section)
      || left.partner.localeCompare(right.partner) || left.title.localeCompare(right.title));
  const countBy = (field) => [...changes.reduce((counts, entry) => counts.set(entry[field], (counts.get(entry[field]) || 0) + 1), new Map())]
    .sort((left, right) => right[1] - left[1]);
  const completedCount = changes.filter((entry) => entry.changeType === 'Completed').length;
  const updatedCount = changes.filter((entry) => entry.changeType === 'Updated').length;
  const newCount = changes.filter((entry) => entry.changeType === 'New').length;
  const scopeLabel = scope === 'all' ? 'All Partner Organizations' : scope;
  const baselineNote = baselineMode === 'snapshot'
    ? `Compared with the verified system snapshot captured at ${hktTimestamp(periodStart)}.`
    : `No historical state snapshot exists for ${hktTimestamp(periodStart)} because reporting was enabled after that time. This initial report reconstructs progress from append-only logs and record update timestamps. Exact before-values are shown only where an audit log exists. Weekly snapshots will provide full before-and-after comparison from the next reporting cycle.`;
  const report = {
    title:`Weekly Progress Report - ${scopeLabel}`,
    scopeLabel,
    periodStart,
    generatedAt,
    generatedBy,
    baselineMode,
    baselineNote,
    changes,
    changeCount:changes.length,
    completedCount,
    updatedCount,
    newCount,
    sectionCounts:countBy('section'),
    partnerCounts:countBy('partner'),
    executiveSummary:changes.length
      ? `${scopeLabel} recorded ${changes.length} material progress changes since Monday at 09:00 HKT: ${completedCount} completed, ${updatedCount} updated, and ${newCount} new. The strongest activity was in ${countBy('section')[0]?.[0] || 'the portal'}, with ${countBy('section')[0]?.[1] || 0} changes. This document includes only records with demonstrable progress during the reporting window.`
      : `${scopeLabel} recorded no material progress changes since Monday at 09:00 HKT. Unchanged and blank records are intentionally excluded.`
  };
  const directoryName = folderTimestamp(generatedAt);
  const directory = path.join(reportRoot, directoryName);
  fs.mkdirSync(directory, { recursive:true });
  const safeScope = scope === 'all' ? 'All-Partners' : scope.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  const originalName = `Weekly-Progress-Report-${safeScope}-${directoryName}.pdf`;
  const storedName = 'weekly-progress-report.pdf';
  await writePdf(path.join(directory, storedName), report);
  const [result] = await pool.execute(
    `INSERT INTO admin_reports
      (partner_scope, period_start, baseline_mode, directory_name, stored_name, original_name, summary_json, generated_by_email)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [scope, periodStart, baselineMode, directoryName, storedName, originalName, JSON.stringify({
      changeCount:report.changeCount,
      completedCount,
      updatedCount,
      newCount,
      sectionCounts:report.sectionCounts,
      partnerCounts:report.partnerCounts
    }), generatedBy]
  );
  return { id:Number(result.insertId), ...report, directoryName, originalName };
}

module.exports = {
  initializeReporting,
  scheduleWeeklyBaselines,
  generateReport,
  reportWeekStart,
  parseJson
};