'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { isDeepStrictEqual } = require('node:util');

const VERSION = 'collapsed-select-v1';
const MARKER = `data-spdasp-ui="${VERSION}"`;
const ARTICLES = /<article\b([^>]*\bclass="asp"[^>]*)>([\s\S]*?)<\/article>/g;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const check = (condition, message) => { if (!condition) throw new Error(message); };
const plain = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const closeDetails = html => html.replace(/<details\b([^>]*)>/gi, (_tag, attributes) =>
  '<details' + attributes.replace(/\s+open(?=\s|=|$)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '') + '>');

const SCRIPT = `const specialization=document.getElementById('specialization');
const filter=document.getElementById('filter');
const update=()=>{
  document.querySelectorAll('.asp').forEach(row=>{
    row.hidden=(specialization.value!=='all'&&row.dataset.program!==specialization.value)
      ||(filter.value==='gaps'&&row.dataset.gap!=='true');
  });
  document.querySelectorAll('.priority-asps,.more-asps').forEach(group=>{
    group.hidden=![...group.querySelectorAll('.asp')].some(row=>!row.hidden);
  });
  const visible=[...document.querySelectorAll('.asp')].filter(row=>!row.hidden).length;
  document.getElementById('visiblePrograms').textContent=visible+' specialization'+(visible===1?'':'s')+' shown';
};
specialization.addEventListener('change',update);
filter.addEventListener('change',update);
update();`;

const STYLE = `.filters #specialization{flex:1 1 300px;min-width:0;max-width:100%}
.filter-count{align-self:center;color:var(--muted);font-size:12px}
.asp>details{margin:0}.asp-status>summary{cursor:pointer}
.asp-summary{display:grid;grid-template-columns:minmax(220px,1.3fr) minmax(0,2fr);gap:18px;align-items:center}
.asp-heading{min-width:0}.asp-heading h3{margin:0;font-size:18px}.asp-heading p{margin:5px 0 0;font-size:12px}
.asp-summary .dimensions{gap:8px}.asp-summary .dimensions section{padding:8px;gap:3px}
.asp-summary .dimensions strong{font-size:11px}.asp-summary .dimensions b{font-size:14px}
.asp-summary .dimensions small{display:none}.asp-detail{margin-top:16px;border-top:1px solid var(--border);padding-top:12px}
.asp-status>summary:focus-visible{outline:2px solid #0067b8;outline-offset:5px;border-radius:4px}
.priority-asps[hidden],.more-asps[hidden]{display:none}
@media(max-width:900px){.asp-summary{grid-template-columns:minmax(0,1fr);gap:10px}}
@media(max-width:500px){.asp{padding:14px}.asp-summary .dimensions{grid-template-columns:repeat(2,minmax(0,1fr))}}`;

function programsIn(html) {
  const programs = [...html.matchAll(ARTICLES)].map((match) => {
    const id = match[1].match(/\bdata-program="([A-Za-z0-9_-]+)"/)?.[1];
    const name = match[2].match(/<h3>([\s\S]*?)<\/h3>/)?.[1];
    check(id && name, 'Each ASP must have its actual source program ID and name.');
    return { id, name, attributes:match[1], body:match[2] };
  });
  check(programs.length && new Set(programs.map(program => program.id)).size === programs.length,
    'ASP program identities are missing or duplicated.');
  return programs;
}

function sourceContent(html) {
  const header = html.match(/<header>([\s\S]*?)<\/header>/)?.[1];
  const spd = html.match(/<section class="card"><h2>Solutions Partner designations[\s\S]*?<\/h2>([\s\S]*?)<\/section>/)?.[1];
  check(header && spd, 'Use the approved actionable report layout with source identity and SPD status rows.');
  return {
    header:plain(header), spd:plain(spd),
    programs:programsIn(html).map(program => ({ id:program.id, text:plain(program.body) })),
    links:[...html.matchAll(/\bhref="([^"]*)"/g)].map(match => match[1])
  };
}

function validateUi(html) {
  check(html.includes(MARKER), 'The report UI version marker is missing.');
  check(!/<details\b[^>]*\sopen(?=[\s=>])/i.test(html), 'Report details must all start collapsed.');
  check(!/<input\b[^>]*(?:id="search"|placeholder="Search specialization")/i.test(html),
    'Specialization selection must not require text entry.');
  const programs = programsIn(html);
  check(programs.every(program => /^\s*<details class="asp-status">/.test(program.body)),
    'Each ASP needs its own collapsed status disclosure.');
  check((html.match(/<select id="specialization"/g) || []).length === 1,
    'The report must have one specialization selector.');
  const selector = html.match(/<select id="specialization"[\s\S]*?<\/select>/)?.[0] || '';
  const ids = [...selector.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
  check(isDeepStrictEqual(ids, ['all', ...programs.map(program => program.id)]),
    'The selector must include every source ASP exactly once, in report order.');
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (match[2].trim() && !/application\/(?:ld\+)?json/i.test(match[1])) new vm.Script(match[2]);
  }
  return programs;
}

function applyReportUi(original) {
  if (original.includes(MARKER)) { validateUi(original); return original; }
  const before = sourceContent(original);
  const programs = programsIn(original);
  let html = closeDetails(original);
  html = html.replace(ARTICLES, (_article, attributes, body) => {
    const head = body.match(/^(\s*<h3>[\s\S]*?<\/h3>\s*<p class="muted">[\s\S]*?<\/p>\s*)(<div class="dimensions">[\s\S]*?<\/div>)([\s\S]*)$/);
    check(head && (head[2].match(/<section\b/g) || []).length === 4,
      'Each ASP must retain its four actual status indicators.');
    return `<article${attributes}><details class="asp-status"><summary><div class="asp-summary"><div class="asp-heading">${head[1]}</div>${head[2]}</div></summary><div class="asp-detail">${head[3]}</div></details></article>`;
  });
  const more = /<details><summary>More \u00b7 (\d+) other ASPs<\/summary>([\s\S]*?)<\/details><\/main>/;
  check(more.test(html), 'The approved More group boundary is unavailable; no report content was dropped.');
  html = html.replace(more, (_group, count, body) => {
    check([...body.matchAll(ARTICLES)].length === Number(count), 'The More group program count differs from its source rows.');
    return `</section><section class="more-asps"><h2>More \u00b7 ${count} other ASPs</h2>${body}</section></main>`;
  });
  check(html.includes('<h2>Priority ASPs</h2>'), 'The priority ASP group is missing.');
  html = html.replace('<h2>Priority ASPs</h2>', '<section class="priority-asps"><h2>Priority ASPs</h2>');
  const otherIds = new Set([...html.match(/<section class="more-asps">([\s\S]*?)<\/main>/)[1].matchAll(ARTICLES)]
    .map(match => match[1].match(/\bdata-program="([^"]+)"/)[1]));
  const options = list => list.map(program => `<option value="${program.id}">${program.name}</option>`).join('');
  const selector = `<select id="specialization" aria-label="Select specialization"><option value="all">All specializations</option><optgroup label="Priority ASPs">${options(programs.filter(program => !otherIds.has(program.id)))}</optgroup><optgroup label="More ASPs">${options(programs.filter(program => otherIds.has(program.id)))}</optgroup></select>`;
  const input = /<input\b[^>]*\bid="search"[^>]*>/g;
  check([...html.matchAll(input)].length === 1, 'The original specialization search control is missing or duplicated.');
  html = html.replace(input, selector);
  check(html.includes('</select></div></section>'), 'The existing gap-filter control boundary is unavailable.');
  html = html.replace('</select></div></section>',
    '</select><span class="filter-count" id="visiblePrograms" role="status" aria-live="polite"></span></div></section>');
  let scripts = 0;
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attributes, code) => {
    if (!/getElementById\(['"]search['"]\)/.test(code)) return tag;
    scripts++;
    return `<script${attributes}>${SCRIPT}</script>`;
  });
  check(scripts === 1, 'The old search handler must be replaced exactly once.');
  html = html.replace('</style>', STYLE + '</style>');
  html = html.replace(/<html\b([^>]*)>/i, `<html$1 ${MARKER}>`);
  validateUi(html);
  check(isDeepStrictEqual(sourceContent(html), before),
    'A source status, metric, date, action, recommendation or link changed during the layout update.');
  return html;
}

async function applyDirectory(sourceDirectory, outputDirectory) {
  const source = path.resolve(sourceDirectory), output = path.resolve(outputDirectory);
  check(source !== output, 'Use a separate new output directory; original reports must remain unchanged.');
  const quality = JSON.parse(await fs.readFile(path.join(source, '_quality.json'), 'utf8'));
  const summary = JSON.parse(await fs.readFile(path.join(source, '_summary.json'), 'utf8'));
  const files = (await fs.readdir(source)).filter(file => file.endsWith('.html')).sort();
  check(quality.ok === true && files.length === 10 && quality.partners?.length === files.length,
    'Use the current validated ten-partner actionable report set.');
  const reports = [];
  for (const file of files) {
    check((await fs.lstat(path.join(source, file))).isFile(), 'A report input is not a regular file.');
    const bytes = await fs.readFile(path.join(source, file));
    const row = quality.partners.find(row => row.file === file);
    check(row && sha(bytes) === row.sha256, 'Source report bytes differ from the validated quality receipt: ' + file);
    const html = applyReportUi(bytes.toString('utf8'));
    reports.push({ file, html, beforeSha256:row.sha256, sha256:sha(html), programs:programsIn(html).length });
  }
  await fs.mkdir(output);
  for (const report of reports) await fs.writeFile(path.join(output, report.file), report.html, { flag:'wx' });
  const uiUpdatedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, '_quality.json'), JSON.stringify({
    ...quality, uiUpdatedAt, uiVersion:VERSION, sourceValuesUnchanged:true,
    partners:quality.partners.map(row => ({ ...row, sha256:reports.find(report => report.file === row.file).sha256 }))
  }, null, 2), { flag:'wx' });
  await fs.writeFile(path.join(output, '_summary.json'), JSON.stringify(
    summary.map(row => ({ ...row, reportPath:path.join(output, path.basename(row.reportPath)) })), null, 2), { flag:'wx' });
  await fs.copyFile(path.join(source, '_source_evidence.json'), path.join(output, '_source_evidence.json'));
  const validation = { ok:true, uiUpdatedAt, version:VERSION, sourceDirectory:source,
    sourceGenerationPreserved:quality.generatedAt, sourceValuesUnchanged:true, reports };
  await fs.writeFile(path.join(output, '_ui-validation.json'), JSON.stringify({
    ...validation, reports:reports.map(({ html, ...receipt }) => receipt)
  }, null, 2), { flag:'wx' });
  return { outDir:output, count:reports.length, summary:path.join(output, '_summary.json'),
    quality:path.join(output, '_quality.json'), uiValidation:path.join(output, '_ui-validation.json') };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    console.error('Usage: node apply-report-ui.cjs <validatedSourceDirectory> <newOutputDirectory>');
    process.exitCode = 1;
  } else applyDirectory(...args).then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { applyReportUi, applyDirectory, sourceContent, validateUi };
