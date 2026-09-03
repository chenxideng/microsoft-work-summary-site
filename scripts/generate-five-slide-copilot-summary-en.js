const path = require('path');
const pptxgen = require(path.join(__dirname, '..', 'gcps-gcr-hk-partners', 'node_modules', 'pptxgenjs'));

const pptx = new pptxgen();
pptx.defineLayout({ name: 'CUSTOM_WIDE', width: 13.333, height: 7.5 });
pptx.layout = 'CUSTOM_WIDE';
pptx.author = 'Charles Deng';
pptx.company = 'Microsoft';
pptx.subject = 'Complete GitHub Copilot prompt-to-production summary';
pptx.title = 'From 258 Prompts to a Production Partner Portal';
pptx.lang = 'en-US';
pptx.theme = { headFontFace: 'Aptos Display', bodyFontFace: 'Aptos', lang: 'en-US' };

const root = path.join(__dirname, '..');
const A = {
  login: path.join(root, 'ppt-assets', 'login-hero-summary.png'),
  register: path.join(root, 'ppt-assets', 'register-card-crop.png'),
  registerSummary: path.join(root, 'ppt-assets', 'register-access-summary.png'),
  platform: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'platform-web-iq.png'),
  engineer: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'levelup-fte-three-steps.png'),
};
const C = {
  black: '101820', charcoal: '24313D', ink: '16324A', white: 'FFFFFF',
  ivory: 'F7F5F0', paper: 'FBFCFD', gray: '637487', line: 'D8E0E7',
  blue: '0078D4', cyan: '00A4A6', mint: '8BD8C8', violet: '6B5ACD',
  coral: 'E65C5C', yellow: 'F2C94C', paleBlue: 'E9F4FB', paleMint: 'E8F7F3',
  paleViolet: 'F0EEFA', paleCoral: 'FCEDEC',
};
const makeShadow = () => ({ type: 'outer', color: C.black, blur: 5, offset: 2, angle: 135, opacity: 0.14 });

function addFooter(slide, number, dark = false) {
  slide.addText('PARTNER FRONTIER TRANSFORMATION', {
    x: 0.58, y: 7.14, w: 3.7, h: 0.16, margin: 0, fontSize: 8.2,
    bold: true, charSpacing: 1.2, color: dark ? 'AFC0CF' : C.gray,
  });
  slide.addText(`${number} / 5`, {
    x: 12.1, y: 7.12, w: 0.65, h: 0.18, margin: 0, align: 'right',
    fontSize: 8.5, bold: true, color: dark ? 'AFC0CF' : C.gray,
  });
}

function addTitle(slide, title, subtitle, number, dark = false) {
  slide.addText(title, {
    x: 0.66, y: 0.38, w: 12, h: 0.56, margin: 0, fontSize: 27,
    bold: true, color: dark ? C.white : C.black,
  });
  slide.addText(subtitle, {
    x: 0.68, y: 1.03, w: 11.7, h: 0.32, margin: 0, fontSize: 12,
    color: dark ? 'AFC0CF' : C.gray,
  });
  addFooter(slide, number, dark);
}

function addBrowser(slide, image, x, y, w, h, label) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h, rectRadius: 0.06, fill: { color: C.white },
    line: { color: C.line, width: 0.8 }, shadow: makeShadow(),
  });
  slide.addShape(pptx.ShapeType.rect, {
    x, y, w, h: 0.31, fill: { color: 'E8EDF2' }, line: { color: 'E8EDF2' },
  });
  ['E65C5C', 'F2C94C', '38B2A3'].forEach((color, index) => slide.addShape(pptx.ShapeType.ellipse, {
    x: x + 0.14 + index * 0.18, y: y + 0.1, w: 0.08, h: 0.08,
    fill: { color }, line: { color },
  }));
  slide.addText(label, {
    x: x + 0.66, y: y + 0.078, w: w - 0.84, h: 0.13, margin: 0,
    fontFace: 'Consolas', fontSize: 6.9, color: C.gray,
  });
  slide.addImage({ path: image, x: x + 0.04, y: y + 0.36, w: w - 0.08, h: h - 0.4, sizing: { type: 'cover', w: w - 0.08, h: h - 0.4 } });
}

function addTag(slide, text, x, y, w, fill, color = C.black) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h: 0.34, rectRadius: 0.07, fill: { color: fill }, line: { color: fill } });
  slide.addText(text, { x: x + 0.06, y: y + 0.082, w: w - 0.12, h: 0.14, margin: 0, align: 'center', fontSize: 8.7, bold: true, color });
}

function addNotes(slide, lines) { slide.addNotes(lines.map((text) => ({ text }))); }

// Slide 1 — Product-led title
{
  const slide = pptx.addSlide();
  slide.background = { color: C.black };
  slide.addText('FROM 258 PROMPTS\nTO PRODUCTION', {
    x: 0.72, y: 0.8, w: 4.45, h: 1.35, margin: 0,
    fontSize: 34, bold: true, color: C.white,
  });
  slide.addText('How GitHub Copilot helped build, secure, deploy and operate the Partner Frontier Transformation Portal.', {
    x: 0.74, y: 2.5, w: 4.05, h: 0.9, margin: 0,
    fontSize: 16.5, bold: true, color: C.mint,
  });
  const stats = [['47', 'major prompt groups'], ['10', 'working days'], ['10', 'partner tenants'], ['8+', 'connected workspaces']];
  stats.forEach((stat, index) => {
    const x = 0.74 + (index % 2) * 2.18;
    const y = 3.82 + Math.floor(index / 2) * 1.05;
    slide.addText(stat[0], { x, y, w: 0.95, h: 0.5, margin: 0, fontSize: 29, bold: true, color: [C.blue, C.violet, C.cyan, C.coral][index] });
    slide.addText(stat[1], { x: x + 0.85, y: y + 0.13, w: 1.12, h: 0.3, margin: 0, fontSize: 10, bold: true, color: 'D5E0E9' });
  });
  slide.addText('29 JUL — 17 AUG 2026', { x: 0.74, y: 6.12, w: 2.6, h: 0.22, margin: 0, fontSize: 10, bold: true, charSpacing: 1.3, color: 'AFC0CF' });
  slide.addText('Prompt → Code → Evidence → Azure VM', { x: 0.74, y: 6.52, w: 3.5, h: 0.25, margin: 0, fontSize: 12, bold: true, color: C.white });
  addBrowser(slide, A.login, 5.22, 0.64, 7.55, 6.18, 'production partner portal');
  addFooter(slide, 1, true);
  addNotes(slide, [
    'Scope: four GitHub Copilot sessions and 258 total turns — 191 in the main build, 13 for distributor work, 35 for resources and reporting, and 19 for final operations.',
    'The result is not a static website. It is a production Node.js application with two sign-in paths, ten partner tenants, more than eight workspaces, MySQL persistence, administration, protected files, reporting and Azure VM deployment.',
    'This five-slide deck is the executive summary. The 89-page Word handbook preserves all 47 major prompt groups and the raw 258-turn index.',
  ]);
}

// Slide 2 — Evolution timeline and complete workstream coverage
{
  const slide = pptx.addSlide();
  slide.background = { color: C.ivory };
  addTitle(slide, 'Three weeks of product evolution', 'Every prompt belongs to one of eight connected workstreams — from first deployment to operational recovery.', 2);

  const phases = [
    ['29 JUL', 'FOUNDATION', 'Portal, domain, sign-in, registration, Home', C.blue],
    ['30–31 JUL', 'GOVERNANCE', 'Roadmap, Admin, tenant controls, draft/lock', C.violet],
    ['3–5 AUG', 'EXECUTION', 'Specialization, build, enablement, UX', C.coral],
    ['6–10 AUG', 'SCALE', 'Disti, resources, calendar, sync, reports', C.cyan],
    ['13–17 AUG', 'OPERATIONS', 'Filters, recovery, data integrity, alerts', C.black],
  ];
  slide.addShape(pptx.ShapeType.line, { x: 0.9, y: 2.33, w: 11.45, h: 0, line: { color: C.line, width: 4 } });
  phases.forEach((phase, index) => {
    const x = 0.72 + index * 2.48;
    slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.62, y: 2.04, w: 0.58, h: 0.58, fill: { color: phase[3] }, line: { color: C.ivory, width: 2 } });
    slide.addText(phase[0], { x, y: 1.5, w: 1.82, h: 0.21, margin: 0, align: 'center', fontSize: 9.5, bold: true, color: phase[3] });
    slide.addText(phase[1], { x: x - 0.12, y: 2.85, w: 2.05, h: 0.25, margin: 0, align: 'center', fontSize: 13, bold: true, color: C.black });
    slide.addText(phase[2], { x: x - 0.12, y: 3.25, w: 2.05, h: 0.66, margin: 0, align: 'center', fontSize: 10.5, color: C.charcoal, fit: 'shrink' });
  });

  const streams = [
    ['BUILD & CONTENT', 'Production site, source-grounded story, responsive experience', C.blue],
    ['IDENTITY & ACCESS', 'Two sign-in paths, approval, tenant and admin boundaries', C.violet],
    ['PLANNING', 'Roadmap, conversations, skilling, offerings and workflow', C.coral],
    ['EXECUTION', 'Readiness, engineers, solution build and enablement evidence', C.cyan],
    ['OPERATIONS', 'Admin, resources, calendar, sync, reporting and recovery', C.black],
  ];
  streams.forEach((stream, index) => {
    const x = 0.72 + index * 2.48;
    slide.addShape(pptx.ShapeType.rect, { x, y: 4.55, w: 2.02, h: 0.07, fill: { color: stream[2] }, line: { color: stream[2] } });
    slide.addText(stream[0], { x, y: 4.88, w: 2.02, h: 0.25, margin: 0, fontSize: 11.5, bold: true, color: C.black, fit: 'shrink' });
    slide.addText(stream[1], { x, y: 5.3, w: 2.02, h: 0.62, margin: 0, fontSize: 10.2, color: C.charcoal, fit: 'shrink' });
  });
  addTag(slide, '47 MAJOR PROMPT GROUPS — 258 RAW TURNS RETAINED', 4.28, 6.38, 4.78, C.black, C.white);
  addNotes(slide, [
    'All 47 major prompt groups are covered by these workstreams. Short visual corrections, Continue/Try Again turns and terminal notifications remain traceable in the Word appendix.',
    'Build & Content includes the site, final DNS host, Home narrative, original PPT diagrams, navigation, responsive behavior and design corrections.',
    'Identity & Access includes MSAL, JWT/JWKS, company-email accounts, bcrypt, account states, partner assignment, distributor access and superadmin controls.',
    'Planning and Execution include the complete Technical Roadmap, Specialization, Frontier Engineers, DP-600, Solution Build, Win Cases and Marketing/Enablement flows.',
    'Operations includes Admin, protected resources, event calendar, SPD/ASP synchronization, weekly reporting, PSA filtering, deployment engineering and production recovery.',
  ]);
}

// Slide 3 — Engineering system, not a list of cards
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  addTitle(slide, 'What Copilot actually delivered', 'One prompt stream crossed the entire product stack — experience, identity, data, deployment and operations.', 3);

  const layers = [
    ['01', 'EXPERIENCE', 'Sign-in, registration, Home, connected workspaces and responsive interaction', C.blue],
    ['02', 'APPLICATION', 'Express APIs, validated CRUD, protected files, health and reporting', C.violet],
    ['03', 'DATA & WORKFLOW', 'Accounts, Roadmap, progress, offerings, events, resources and snapshots', C.coral],
    ['04', 'SECURITY', 'MSAL, JWT/JWKS, bcrypt, partner scope, admin boundaries and audit', C.cyan],
  ];
  layers.forEach((layer, index) => {
    const y = 1.5 + index * 1.08;
    slide.addText(layer[0], { x: 0.72, y: y + 0.03, w: 0.45, h: 0.22, margin: 0, fontSize: 11, bold: true, color: layer[3] });
    slide.addText(layer[1], { x: 1.35, y, w: 1.75, h: 0.26, margin: 0, fontSize: 13.5, bold: true, color: C.black, fit: 'shrink' });
    slide.addText(layer[2], { x: 3.25, y, w: 4.8, h: 0.42, margin: 0, fontSize: 10.6, color: C.charcoal, fit: 'shrink' });
    slide.addShape(pptx.ShapeType.line, { x: 0.72, y: y + 0.66, w: 7.55, h: 0, line: { color: C.line, width: 0.8 } });
  });
  slide.addText('SOURCE MATERIAL  →  UI + API  →  MYSQL  →  AZURE VM  →  PRODUCTION EVIDENCE', {
    x: 0.72, y: 6.18, w: 7.55, h: 0.2, margin: 0, fontSize: 9.7, bold: true, charSpacing: 0.6, color: C.blue,
  });

  slide.addShape(pptx.ShapeType.rect, { x: 8.65, y: 1.5, w: 3.98, h: 5.11, fill: { color: C.white }, line: { color: C.line }, shadow: makeShadow() });
  slide.addText('PRODUCTION TOOLCHAIN', { x: 9.02, y: 1.85, w: 2.7, h: 0.22, margin: 0, fontSize: 10, bold: true, charSpacing: 1.2, color: C.blue });
  const tools = [
    ['GitHub', 'Source, history and review'], ['Azure VM', 'Linux production host'],
    ['systemd', 'Process lifecycle'], ['Caddy', 'HTTPS reverse proxy'],
    ['PowerShell', 'Staging and remote release'], ['Scheduled Task', 'Weekly report synchronization'],
  ];
  tools.forEach((tool, index) => {
    const y = 2.35 + index * 0.65;
    slide.addText(tool[0], { x: 9.02, y, w: 1.28, h: 0.2, margin: 0, fontSize: 11.5, bold: true, color: C.black });
    slide.addText(tool[1], { x: 10.45, y, w: 1.78, h: 0.24, margin: 0, fontSize: 9.3, color: C.gray, fit: 'shrink' });
    if (index < tools.length - 1) slide.addShape(pptx.ShapeType.line, { x: 9.02, y: y + 0.39, w: 3.08, h: 0, line: { color: C.line, width: 0.8 } });
  });
  addTag(slide, '10 / 10 SPD–ASP REPORTS', 9.08, 6.0, 3.12, C.paleMint, C.cyan);
  addNotes(slide, [
    'Primary code surfaces: server.js, app.js, home.html, home.js, home.css and reporting.js.',
    'Deployment surfaces: deploy-gcps-now.ps1, deploy-gcps-full.ps1, the systemd unit and Caddyfile.',
    'Automation surfaces: sync-spdasp-reports.ps1, register-spdasp-sync.ps1 and the admin report archive.',
    'Copilot also diagnosed production-only failures: missing Bearer headers for image/PDF elements, legacy records without stable IDs, CSS selector precedence, incorrect draft/submitted read priority, and PowerShell CRLF/quoting failures.',
  ]);
}

// Slide 4 — Prompt workbench
{
  const slide = pptx.addSlide();
  slide.background = { color: C.black };
  addTitle(slide, 'The reusable prompting system', 'A strong prompt defines behavior, boundaries and proof — then Copilot runs the engineering loop.', 4, true);

  const stages = [
    ['01', 'FRAME', 'User + outcome'], ['02', 'LOCATE', 'Route + data flow'],
    ['03', 'CHANGE', 'Smallest edit'], ['04', 'VALIDATE', 'API + DB + UI'],
    ['05', 'RELEASE', 'Stage + health'], ['06', 'LEARN', 'Feed evidence back'],
  ];
  stages.forEach((stage, index) => {
    const x = 0.82 + (index % 3) * 2.1;
    const y = 1.5 + Math.floor(index / 3) * 1.08;
    const color = [C.blue, C.violet, C.coral, C.yellow, C.cyan, C.mint][index];
    slide.addText(stage[0], { x, y, w: 0.45, h: 0.2, margin: 0, fontSize: 9.5, bold: true, color });
    slide.addText(stage[1], { x: x + 0.55, y, w: 1.25, h: 0.22, margin: 0, fontSize: 12.5, bold: true, color: C.white });
    slide.addText(stage[2], { x: x + 0.55, y: y + 0.37, w: 1.32, h: 0.3, margin: 0, fontSize: 10.2, color: 'C6D2DC', fit: 'shrink' });
  });

  slide.addShape(pptx.ShapeType.roundRect, { x: 7.18, y: 1.48, w: 5.45, h: 4.72, rectRadius: 0.05, fill: { color: '182734' }, line: { color: '385064' } });
  slide.addText('REPRESENTATIVE PRODUCTION PROMPT', { x: 7.58, y: 1.84, w: 3.15, h: 0.2, margin: 0, fontSize: 9.5, bold: true, charSpacing: 1.1, color: C.mint });
  const promptRows = [
    ['OUTCOME', 'Build the Technical Roadmap with specialization, skilling, offerings and four conversation priorities.'],
    ['ACCESS', 'A normal user can access only the partner scope assigned by an administrator.'],
    ['DATA', 'Support Draft / Submit / Lock; persist every change in MySQL and record HKT audit history.'],
    ['PROOF', 'Verify 401/403, persistence after refresh, API/DB state and 375px / 1440px layouts.'],
    ['RELEASE', 'Deploy through staging, systemd and Caddy; confirm health and the public feature fingerprint.'],
  ];
  promptRows.forEach((row, index) => {
    const y = 2.37 + index * 0.58;
    slide.addText(row[0], { x: 7.58, y, w: 0.85, h: 0.18, margin: 0, fontFace: 'Consolas', fontSize: 8.8, bold: true, color: [C.blue, C.violet, C.coral, C.yellow, C.cyan][index] });
    slide.addText(row[1], { x: 8.62, y, w: 3.55, h: 0.4, margin: 0, fontSize: 10.4, color: C.white, fit: 'shrink' });
  });
  slide.addText('Constraint: do not expose secrets, change unrelated files or claim success without production evidence.', {
    x: 7.58, y: 5.55, w: 4.52, h: 0.35, margin: 0, fontSize: 9.2, italic: true, color: 'AFC0CF', fit: 'shrink',
  });
  slide.addText('When a check fails', { x: 0.82, y: 4.2, w: 2.2, h: 0.25, margin: 0, fontSize: 15, bold: true, color: C.mint });
  slide.addText('Capture the exact error, screenshot, network response or database state. Fix the same control point, then rerun the original check before widening scope.', {
    x: 0.82, y: 4.72, w: 5.65, h: 0.9, margin: 0, fontSize: 12.2, color: C.white,
  });
  addTag(slide, 'FULL 258-TURN INDEX IN THE WORD HANDBOOK', 3.95, 6.44, 5.12, '13766F', C.white);
  addNotes(slide, [
    'A production prompt has six components: context, outcome, scope, rules, acceptance criteria and constraints.',
    'A visual correction should name the viewport, element, actual versus expected state, protected elements and the exact computed-style or overflow check.',
    'A production debugging prompt should move through DNS/TLS, Caddy, systemd, Node route, authentication, database and front end — one falsifiable hypothesis at a time.',
    'A deployment prompt should require staging, locked dependencies, service restart, Caddy validation, local/public health, a feature fingerprint and rollback. File transfer alone is not completion.',
  ]);
}

// Slide 5 — Outcome and handoff
{
  const slide = pptx.addSlide();
  slide.background = { color: C.ivory };
  addTitle(slide, 'The result: a repeatable prompt-to-production playbook', 'The portal is the proof; the durable asset is the engineering method and its complete evidence trail.', 5);
  addBrowser(slide, A.registerSummary, 0.68, 1.5, 4.05, 4.9, 'production access workflow');

  const outcomes = [
    ['PRODUCT', '2 sign-in paths · 10 partners · 8+ workspaces · Admin · resources · reports', C.blue],
    ['SECURITY', 'JWT/JWKS · bcrypt · server-resolved scope · protected files', C.violet],
    ['DATA', 'Durable MySQL workflows · audit · snapshots · stable IDs · recovery', C.coral],
    ['DELIVERY', 'Azure VM · systemd · Caddy HTTPS · staging · health verification', C.cyan],
    ['OPERATIONS', 'Atomic 10/10 sync · scheduled execution · weekly delta PDF · backups', C.black],
  ];
  outcomes.forEach((outcome, index) => {
    const y = 1.5 + index * 0.96;
    slide.addText(outcome[0], { x: 5.15, y: y + 0.06, w: 1.05, h: 0.2, margin: 0, fontSize: 9.3, bold: true, charSpacing: 0.7, color: outcome[2] });
    slide.addText(outcome[1], { x: 6.45, y, w: 5.72, h: 0.46, margin: 0, fontSize: 10.4, bold: true, color: C.ink, fit: 'shrink' });
    slide.addShape(pptx.ShapeType.line, { x: 5.15, y: y + 0.66, w: 7.15, h: 0, line: { color: C.line, width: 0.8 } });
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 5.15, y: 6.24, w: 7.15, h: 0.65, rectRadius: 0.05, fill: { color: C.black }, line: { color: C.black } });
  slide.addText('47 CHAPTERS   ·   258 TURNS   ·   0 OPEN XML ERRORS', {
    x: 5.45, y: 6.46, w: 6.55, h: 0.18, margin: 0, align: 'center', fontSize: 9.2, bold: true, color: C.white,
  });
  addNotes(slide, [
    'The complete evidence is in Partner_Portal_All_GitHub_Copilot_Prompts_and_Actions.docx, which is at least 89 pages.',
    'Every major chapter contains the representative original prompt, business intent, Copilot actions, primary files, validation evidence and a reusable improved prompt.',
    'The appendix contains all four raw session exports and all 258 turns, including Continue, Try Again, terminal notifications and visual corrections.',
    'Three durable lessons: authorization must be enforced on the server; data relationships need stable IDs; a deployment is complete only after public evidence and a recovery path exist.',
  ]);
}

const output = path.join(root, 'Partner_Portal_Copilot_All_Content_5_Slide_Summary_EN.pptx');
pptx.writeFile({ fileName: output });
