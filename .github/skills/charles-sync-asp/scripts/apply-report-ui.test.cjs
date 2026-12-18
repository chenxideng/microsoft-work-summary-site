'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { applyReportUi, sourceContent } = require('./apply-report-ui.cjs');

function fixture() {
  const program = (id, name, gap) => `<article class="asp" data-program="${id}" data-search="${id}" data-gap="${gap}"><h3>${name}</h3><p class="muted">${id} | Azure</p><div class="dimensions">${['Designation','Performance','Certification','Audit / enrolment'].map(label =>
    `<section class="${gap ? 'gap' : 'ok'}"><strong>${label}</strong><b>${gap ? 'Gap' : 'Achieved'}</b><small>Source description</small></section>`).join('')}</div><p>ACR 0; target 15000; missing 15000.</p><details open><summary>Source evidence</summary><p>Enrolment 2026-02-02 to 2027-02-02</p><a href="https://example.test/source?partner=1&amp;program=${id}">Actual recommendation</a></details></article>`;
  return `<!doctype html><html lang="en"><head><style>.asp{padding:20px}</style></head><body><main>
    <header>Partner One ID: 1; Partner: Fixture; Generated: original; Live source read: original</header>
    <section class="card"><h2>Solutions Partner designations</h2><details open><summary>Data &amp; AI | Gap | Score 44</summary><p>Actual SPD recommendation</p></details><details open="open"><summary>Security | Achieved</summary><p>Real zero 0 retained</p></details></section>
    <section class="card"><h2>ASP status</h2><div class="filters"><input id="search" placeholder="Search specialization"><select id="filter"><option value="all">All</option><option value="gaps">Gaps only</option></select></div></section>
    <h2>Priority ASPs</h2>${program('AzureAIASP','AI Platform',true)}${program('CopilotASP','Microsoft 365 Copilot',false)}
    <details><summary>More \u00b7 1 other ASPs</summary>${program('OtherASP','Other &amp; further ASP',true)}</details></main>
    <script>document.getElementById('search').addEventListener('input',()=>{});</script></body></html>`;
}

test('each SPD and ASP starts collapsed with names/status visible and all source content preserved', () => {
  const original = fixture(), updated = applyReportUi(original);
  assert.deepEqual(sourceContent(updated), sourceContent(original));
  assert.equal((updated.match(/class="asp-status"/g) || []).length, 3);
  assert.doesNotMatch(updated, /<details[^>]*\sopen[ >]/);
  assert.match(updated, /<section class="more-asps"><h2>More/);
  assert.match(updated, /<select id="specialization"/);
  assert.match(updated, /<option value="OtherASP">Other &amp; further ASP<\/option>/);
  assert.doesNotMatch(updated, /<input\b|addEventListener\('input'/);
  assert.equal(applyReportUi(updated), updated, 'Repeated generation must not nest another disclosure or selector.');
});

test('specialization dropdown and gap filter combine without opening detail rows or changing source states', () => {
  const html = applyReportUi(fixture()), events = {};
  const selection = { value:'all', addEventListener:(name, handler) => { events.selection = handler; } };
  const filter = { value:'all', addEventListener:(name, handler) => { events.filter = handler; } };
  const rows = [
    { dataset:{ program:'AzureAIASP', gap:'true' }, hidden:false, open:false },
    { dataset:{ program:'CopilotASP', gap:'false' }, hidden:false, open:false },
    { dataset:{ program:'OtherASP', gap:'true' }, hidden:false, open:false }
  ];
  const groups = [
    { hidden:false, querySelectorAll:() => rows.slice(0, 2) },
    { hidden:false, querySelectorAll:() => rows.slice(2) }
  ];
  const count = { textContent:'' };
  const document = {
    getElementById:id => ({ specialization:selection, filter, visiblePrograms:count })[id],
    querySelectorAll:selector => selector === '.asp' ? rows : groups
  };
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
  vm.runInNewContext(script, { document });
  assert.equal(count.textContent, '3 specializations shown');
  selection.value = 'OtherASP'; events.selection();
  assert.deepEqual(rows.map(row => row.hidden), [true,true,false]);
  assert.deepEqual(groups.map(group => group.hidden), [true,false]);
  selection.value = 'CopilotASP'; filter.value = 'gaps'; events.filter();
  assert.ok(rows.every(row => row.hidden));
  selection.value = 'all'; events.selection();
  assert.deepEqual(rows.map(row => row.hidden), [false,true,false]);
  assert.ok(rows.every(row => row.open === false));
});

test('unexpected layouts and duplicated source identities fail explicitly instead of dropping statuses', () => {
  assert.throws(() => applyReportUi(fixture().replace('data-program="OtherASP"', 'data-program="AzureAIASP"')), /duplicated/);
  assert.throws(() => applyReportUi(fixture().replace('<div class="dimensions">', '<div class="missing">')), /four/);
  assert.throws(() => applyReportUi(fixture().replace('id="search"', 'id="unknown"')), /control/);
});

test('a legitimate empty More group retains every priority status and does not invent a selectable program', () => {
  const original = fixture().replace(/<details><summary>More[\s\S]*?<\/details><\/main>/,
    '<details><summary>More \u00b7 0 other ASPs</summary></details></main>');
  const updated = applyReportUi(original);
  assert.deepEqual(sourceContent(updated), sourceContent(original));
  assert.equal((updated.match(/class="asp-status"/g) || []).length, 2);
  assert.doesNotMatch(updated, /<option value="OtherASP"/);
});
