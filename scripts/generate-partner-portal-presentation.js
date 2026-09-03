const path = require('path');
const pptxgen = require(path.join(__dirname, '..', 'gcps-gcr-hk-partners', 'node_modules', 'pptxgenjs'));

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_WIDE';
pptx.author = 'Charles Deng';
pptx.company = 'Microsoft';
pptx.subject = 'GitHub Copilot-driven Partner Portal development and Azure deployment';
pptx.title = 'From Prompt to Production: Building the Partner Frontier Transformation Portal';
pptx.lang = 'en-US';
pptx.theme = {
  headFontFace: 'Aptos Display',
  bodyFontFace: 'Aptos',
  lang: 'en-US',
};
pptx.defineLayout({ name: 'CUSTOM_WIDE', width: 13.333, height: 7.5 });
pptx.layout = 'CUSTOM_WIDE';

const C = {
  ink: '12233F',
  navy: '183A5A',
  blue: '0067B8',
  cyan: '00A4A6',
  teal: '2AAE9B',
  violet: '6954C6',
  magenta: 'C239B3',
  coral: 'E85D5D',
  gold: 'F4B400',
  white: 'FFFFFF',
  paper: 'F7FAFC',
  ice: 'EAF4FB',
  mint: 'E7F6F2',
  lilac: 'F0EDFB',
  mist: 'EEF2F6',
  gray: '617287',
  line: 'CCD8E3',
  dark: '091525',
};

const root = path.join(__dirname, '..');
const A = {
  login: path.join(root, 'ppt-assets', 'portal-login.png'),
  register: path.join(root, 'ppt-assets', 'portal-register.png'),
  loginHero: path.join(root, 'ppt-assets', 'login-hero-crop.png'),
  registerHero: path.join(root, 'ppt-assets', 'register-hero-crop.png'),
  registerCard: path.join(root, 'ppt-assets', 'register-card-crop.png'),
  platform: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'platform-web-iq.png'),
  specialization: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'frontier-engineer-badge-process.png'),
  engineerSteps: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'levelup-fte-three-steps.png'),
  gtm: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'gtm-framework-original.png'),
  disti: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'distributor-capability-score.png'),
  partnerMenu: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'partner-offer-menu', 'Slide1.PNG'),
};

const SW = 13.333;
const SH = 7.5;
const makeShadow = () => ({ type: 'outer', color: '12233F', blur: 4, offset: 2, angle: 135, opacity: 0.14 });

function addFooter(slide, number, dark = false) {
  slide.addText('PARTNER FRONTIER TRANSFORMATION', {
    x: 0.55, y: 7.16, w: 3.8, h: 0.16, margin: 0,
    fontFace: 'Aptos', fontSize: 8.5, bold: true, charSpacing: 1.2,
    color: dark ? 'B6CAE1' : C.gray,
  });
  slide.addText(String(number).padStart(2, '0'), {
    x: 12.25, y: 7.12, w: 0.5, h: 0.2, margin: 0,
    fontFace: 'Aptos', fontSize: 9, bold: true, align: 'right',
    color: dark ? 'B6CAE1' : C.gray,
  });
}

function title(slide, text, subtitle, number, dark = false) {
  slide.addText(text, {
    x: 0.62, y: 0.42, w: 11.9, h: 0.55, margin: 0,
    fontFace: 'Aptos Display', fontSize: 27, bold: true,
    color: dark ? C.white : C.ink,
  });
  if (subtitle) {
    slide.addText(subtitle, {
      x: 0.64, y: 1.04, w: 11.6, h: 0.34, margin: 0,
      fontFace: 'Aptos', fontSize: 12.5, color: dark ? 'B6CAE1' : C.gray,
    });
  }
  addFooter(slide, number, dark);
}

function addBrowser(slide, image, x, y, w, h, label) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h, rectRadius: 0.07,
    fill: { color: C.white }, line: { color: C.line, width: 1 }, shadow: makeShadow(),
  });
  slide.addShape(pptx.ShapeType.rect, {
    x, y, w, h: 0.34, fill: { color: 'E9EEF4' }, line: { color: 'E9EEF4' },
  });
  ['E85D5D', 'F4B400', '2AAE9B'].forEach((color, index) => {
    slide.addShape(pptx.ShapeType.ellipse, {
      x: x + 0.16 + index * 0.2, y: y + 0.105, w: 0.09, h: 0.09,
      fill: { color }, line: { color },
    });
  });
  slide.addText(label, {
    x: x + 0.72, y: y + 0.085, w: w - 0.92, h: 0.13, margin: 0,
    fontSize: 7.5, color: C.gray, fontFace: 'Consolas',
  });
  slide.addImage({ path: image, x: x + 0.05, y: y + 0.39, w: w - 0.1, h: h - 0.44, sizing: { type: 'cover', w: w - 0.1, h: h - 0.44 } });
}

function addPill(slide, text, x, y, w, color = C.blue, fill = C.ice) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h: 0.36, rectRadius: 0.08,
    fill: { color: fill }, line: { color: fill },
  });
  slide.addText(text, {
    x: x + 0.08, y: y + 0.085, w: w - 0.16, h: 0.14, margin: 0,
    fontSize: 9, bold: true, align: 'center', color,
  });
}

function addStat(slide, value, label, x, y, w, color = C.blue) {
  slide.addText(value, {
    x, y, w, h: 0.62, margin: 0,
    fontFace: 'Aptos Display', fontSize: 35, bold: true, color,
  });
  slide.addText(label, {
    x, y: y + 0.7, w, h: 0.42, margin: 0,
    fontSize: 11, bold: true, color: C.ink,
  });
}

function addCard(slide, x, y, w, h, heading, body, accent = C.blue, fill = C.white) {
  slide.addShape(pptx.ShapeType.rect, {
    x, y, w, h, fill: { color: fill }, line: { color: C.line, width: 0.8 }, shadow: makeShadow(),
  });
  slide.addShape(pptx.ShapeType.rect, { x, y, w: 0.07, h, fill: { color: accent }, line: { color: accent } });
  slide.addText(heading, {
    x: x + 0.25, y: y + 0.2, w: w - 0.42, h: 0.32, margin: 0,
    fontSize: 15, bold: true, color: C.ink,
  });
  slide.addText(body, {
    x: x + 0.25, y: y + 0.65, w: w - 0.42, h: h - 0.82, margin: 0,
    fontSize: 10.8, color: C.gray, breakLine: false, valign: 'top',
  });
}

function addStep(slide, number, heading, body, x, y, w, color) {
  slide.addShape(pptx.ShapeType.ellipse, {
    x, y, w: 0.55, h: 0.55, fill: { color }, line: { color },
  });
  slide.addText(String(number), {
    x, y: y + 0.13, w: 0.55, h: 0.2, margin: 0,
    fontSize: 13, bold: true, align: 'center', color: C.white,
  });
  slide.addText(heading, {
    x: x + 0.75, y: y + 0.02, w: w - 0.75, h: 0.25, margin: 0,
    fontSize: 14, bold: true, color: C.ink,
  });
  slide.addText(body, {
    x: x + 0.75, y: y + 0.34, w: w - 0.75, h: 0.5, margin: 0,
    fontSize: 10.5, color: C.gray,
  });
}

function addNotes(slide, notes) {
  slide.addNotes(notes.map((text) => ({ text })));
}

// 1. Title
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 5.25, h: SH, fill: { color: C.dark }, line: { color: C.dark } });
  slide.addText('FROM PROMPT\nTO PRODUCTION', {
    x: 0.7, y: 1.08, w: 4.35, h: 1.45, margin: 0,
    fontFace: 'Aptos Display', fontSize: 34, bold: true, color: C.white,
    breakLine: false, valign: 'mid',
  });
  slide.addText('Building the Partner Frontier Transformation Portal with GitHub Copilot, GitHub and Azure', {
    x: 0.72, y: 2.82, w: 3.95, h: 1.15, margin: 0,
    fontSize: 16.5, bold: true, color: '9FE1D5', valign: 'top',
  });
  slide.addText('A three-week development journey, rebuilt as a repeatable partner playbook.', {
    x: 0.72, y: 4.24, w: 3.8, h: 0.65, margin: 0,
    fontSize: 12, color: 'B6CAE1',
  });
  addPill(slide, 'LIVE PORTAL DEMO', 0.72, 5.28, 1.8, C.dark, C.teal);
  slide.addText('Charles Deng  |  August 2026', { x: 0.72, y: 6.15, w: 3.4, h: 0.25, margin: 0, fontSize: 10.5, color: 'B6CAE1' });
  addBrowser(slide, A.loginHero, 5.05, 0.62, 7.7, 6.2, 'gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com/login');
  addNotes(slide, [
    'Open by showing the production portal, not a marketing concept. The story is how a real partner operating model became a secure production application in roughly three weeks.',
    'The deck focuses on the method: prompt quality, rapid validation, Git discipline, and Azure deployment controls.',
  ]);
}

// 2. Business challenge
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'The challenge was operational, not cosmetic', 'A single workspace had to connect strategy, readiness, execution and evidence.', 2);
  addStat(slide, '10', 'Partner organizations', 0.75, 1.75, 2.1, C.blue);
  addStat(slide, '8+', 'Connected workspaces', 3.0, 1.75, 2.1, C.violet);
  addStat(slide, '2', 'Authentication paths', 5.25, 1.75, 2.1, C.teal);
  slide.addShape(pptx.ShapeType.rect, { x: 0.75, y: 3.25, w: 6.65, h: 2.45, fill: { color: C.white }, line: { color: C.line }, shadow: makeShadow() });
  slide.addText('What the portal needed to do', { x: 1.05, y: 3.55, w: 3.1, h: 0.35, margin: 0, fontSize: 18, bold: true, color: C.ink });
  slide.addText([
    { text: 'Translate FY27 strategy into partner-specific plans', options: { bullet: true, breakLine: true } },
    { text: 'Track specializations, skilling, offerings and events', options: { bullet: true, breakLine: true } },
    { text: 'Protect every tenant and every administrative action', options: { bullet: true, breakLine: true } },
    { text: 'Deploy and update without interrupting production', options: { bullet: true } },
  ], { x: 1.05, y: 4.12, w: 5.8, h: 1.2, margin: 0.03, fontSize: 12.5, color: C.gray, paraSpaceAfterPt: 9, breakLine: false });
  addBrowser(slide, A.registerHero, 7.75, 1.55, 4.85, 4.9, 'production /register');
  addNotes(slide, [
    'The user experience is only the visible layer. The hard requirements were identity, tenant isolation, auditable changes, operational reporting and safe deployment.',
    'Two authentication paths were required: Microsoft Entra ID and approved company-email accounts.',
  ]);
}

// 3. Timeline
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  title(slide, 'Three weeks of continuous product evolution', 'The build moved from access to planning, execution, automation and reporting.', 3);
  slide.addShape(pptx.ShapeType.line, { x: 1.0, y: 3.6, w: 11.15, h: 0, line: { color: C.line, width: 4 } });
  const events = [
    ['29 Jul', 'Portal foundation', 'Login, registration, Node service, Caddy'],
    ['30–31 Jul', 'Governed planning', 'Entra, MySQL, roadmap, admin, tenancy'],
    ['3–5 Aug', 'Execution workspaces', 'Specialization, solution build, enablement'],
    ['6–10 Aug', 'Scale and resources', 'Distributor workspace, SPD/ASP, resources'],
    ['13–17 Aug', 'Operational maturity', 'Filters, recovery, reports, alerts'],
  ];
  events.forEach((event, index) => {
    const x = 0.8 + index * 2.5;
    const up = index % 2 === 0;
    const color = [C.blue, C.violet, C.teal, C.coral, C.ink][index];
    slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.58, y: 3.3, w: 0.6, h: 0.6, fill: { color }, line: { color: C.white, width: 2 } });
    slide.addText(event[0], { x, y: up ? 1.55 : 4.2, w: 1.75, h: 0.28, margin: 0, align: 'center', fontSize: 12, bold: true, color });
    slide.addText(event[1], { x: x - 0.2, y: up ? 1.98 : 4.62, w: 2.15, h: 0.36, margin: 0, align: 'center', fontSize: 14, bold: true, color: C.ink });
    slide.addText(event[2], { x: x - 0.2, y: up ? 2.48 : 5.12, w: 2.15, h: 0.7, margin: 0, align: 'center', fontSize: 10.5, color: C.gray });
    slide.addShape(pptx.ShapeType.line, { x: x + 0.88, y: up ? 2.95 : 3.9, w: 0, h: up ? 0.35 : 0.3, line: { color, width: 1.5 } });
  });
  addPill(slide, '258 COPILOT CHAT TURNS ANALYZED', 4.75, 6.35, 3.85, C.violet, C.lilac);
  addNotes(slide, [
    'This timeline comes from the actual Copilot session history and workspace file timestamps, not reconstructed marketing milestones.',
    'The key learning is that production software emerged through many small, validated iterations rather than one perfect prompt.',
  ]);
}

// 4. Copilot loop
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'GitHub Copilot became the development operating system', 'The repeatable loop mattered more than any individual model response.', 4);
  const steps = [
    ['Frame', 'Business rule + user + acceptance criteria'],
    ['Locate', 'Find the owning route, UI call and data model'],
    ['Change', 'Make the smallest testable edit'],
    ['Validate', 'Run syntax, API, browser and data checks'],
    ['Deploy', 'Stage, restart, health check and verify'],
    ['Learn', 'Feed exact evidence into the next prompt'],
  ];
  slide.addShape(pptx.ShapeType.ellipse, {
    x: 2.55, y: 1.48, w: 8.2, h: 4.95,
    fill: { color: C.paper, transparency: 100 },
    line: { color: C.line, width: 2, dash: 'dash' },
  });
  steps.forEach((step, index) => {
    const angle = (Math.PI * 2 * index) / steps.length - Math.PI / 2;
    const cx = 6.65 + Math.cos(angle) * 3.65;
    const cy = 3.95 + Math.sin(angle) * 2.05;
    const color = [C.blue, C.violet, C.magenta, C.coral, C.teal, C.ink][index];
    slide.addShape(pptx.ShapeType.ellipse, { x: cx - 0.46, y: cy - 0.46, w: 0.92, h: 0.92, fill: { color }, line: { color: C.white, width: 2 } });
    slide.addText(String(index + 1), { x: cx - 0.46, y: cy - 0.13, w: 0.92, h: 0.25, margin: 0, align: 'center', fontSize: 16, bold: true, color: C.white });
    const tx = cx < 6.65 ? cx - 2.45 : cx + 0.62;
    slide.addText(step[0], { x: tx, y: cy - 0.32, w: 1.75, h: 0.28, margin: 0, fontSize: 14, bold: true, color: C.ink, align: cx < 6.65 ? 'right' : 'left' });
    slide.addText(step[1], { x: tx - (cx < 6.65 ? 0.3 : 0), y: cy + 0.05, w: 2.05, h: 0.55, margin: 0, fontSize: 9.5, color: C.gray, align: cx < 6.65 ? 'right' : 'left' });
  });
  slide.addShape(pptx.ShapeType.ellipse, { x: 5.4, y: 2.75, w: 2.5, h: 2.5, fill: { color: C.white }, line: { color: C.line, width: 1.5 }, shadow: makeShadow() });
  slide.addText('COPILOT\nAGENT MODE', { x: 5.73, y: 3.45, w: 1.84, h: 0.75, margin: 0, align: 'center', valign: 'mid', fontSize: 19, bold: true, color: C.blue });
  addNotes(slide, [
    'The strongest prompt pattern was: state the business behavior, ask Copilot to locate the controlling code path, make a narrow edit, then immediately validate.',
    'We explicitly avoided broad rewrites after a failure. The same failing check was rerun until the local defect was closed.',
  ]);
}

// 5. Prompt anatomy
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  title(slide, 'A production-grade prompt has six parts', 'Specific constraints turn a conversation into an executable engineering task.', 5, true);
  const labels = [
    ['Context', 'Which page, role and current behavior?'],
    ['Outcome', 'What must the user be able to do?'],
    ['Scope', 'Which modules may change?'],
    ['Rules', 'Identity, data, tenant and workflow logic'],
    ['Acceptance', 'Observable API and browser results'],
    ['Limits', 'Secrets, unrelated files and compatibility'],
  ];
  labels.forEach((item, index) => {
    const x = 0.75 + (index % 3) * 2.25;
    const y = 1.65 + Math.floor(index / 3) * 1.55;
    addCard(slide, x, y, 2.0, 1.18, item[0], item[1], [C.blue, C.violet, C.teal, C.coral, C.gold, C.magenta][index], C.paper);
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 7.65, y: 1.55, w: 4.9, h: 4.55, rectRadius: 0.06, fill: { color: '101F34' }, line: { color: '39516C' } });
  slide.addText('EXAMPLE PROMPT', { x: 8.05, y: 1.92, w: 1.8, h: 0.2, margin: 0, fontSize: 9, bold: true, charSpacing: 1.4, color: '9FE1D5' });
  slide.addText('“Add PSA filtering to Prioritized Partner Offerings. The API must return spsaAssigned. Use one predicate for both the progress summary and visible cards. Preserve tenant authorization. Validate All + each PSA, refresh persistence, and mobile layout. Do not change unrelated pages.”', {
    x: 8.05, y: 2.38, w: 4.05, h: 2.7, margin: 0,
    fontFace: 'Consolas', fontSize: 14, color: C.white, breakLine: false, valign: 'mid',
  });
  slide.addText('The prompt defines behavior, ownership, security and proof.', { x: 8.05, y: 5.42, w: 3.95, h: 0.35, margin: 0, fontSize: 11, bold: true, color: 'B6CAE1' });
  addNotes(slide, [
    'Use this slide as the live prompting template. The example is taken from a real feature refinement in the portal.',
    'The acceptance criteria are intentionally concrete: All plus each PSA, both summary and cards, persistence after refresh, and mobile layout.',
  ]);
}

// 6. Access demo
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'Demo 1 — Secure access before workspace access', 'Identity is verified first; partner scope is assigned and enforced separately.', 6);
  addBrowser(slide, A.loginHero, 0.65, 1.52, 5.85, 4.95, 'production /login — value and access promise');
  addBrowser(slide, A.registerCard, 6.83, 1.52, 5.85, 4.95, 'production /register — approval workflow');
  addPill(slide, 'ENTRA ID + COMPANY EMAIL', 1.7, 6.58, 2.75, C.blue, C.ice);
  addPill(slide, 'ADMIN-APPROVED PARTNER SCOPE', 8.0, 6.58, 3.25, C.teal, C.mint);
  addNotes(slide, [
    'Live demo: show the login page and the registration page. Do not enter credentials on screen.',
    'Explain the separation between authentication and authorization. A valid identity still receives no partner data until an administrator assigns the approved scope.',
  ]);
}

// 7. Workspace map
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  title(slide, 'Demo 2 — One portal, multiple connected workspaces', 'Every module shares identity, partner context, progress and audit history.', 7);
  const modules = [
    ['Transformation Home', 'FY27 story and customer conversations', C.blue],
    ['Technical Roadmap', 'Governed plan, draft and submission', C.violet],
    ['Specialization Status', 'Readiness, audit and badge tracking', C.magenta],
    ['Solution Build', 'Offering milestones and win cases', C.coral],
    ['Marketing & Enablement', 'Events, evidence and outcomes', C.gold],
    ['Resources Center', 'Protected, searchable partner assets', C.teal],
    ['Disti Workspace', 'Distributor-only capability motions', C.navy],
    ['Admin & Reporting', 'Approval, configuration and weekly delta', C.ink],
  ];
  modules.forEach((module, index) => {
    const x = 0.72 + (index % 4) * 3.13;
    const y = 1.58 + Math.floor(index / 4) * 2.25;
    addCard(slide, x, y, 2.8, 1.7, module[0], module[1], module[2], index < 4 ? C.paper : C.white);
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 4.52, y: 5.92, w: 4.3, h: 0.62, rectRadius: 0.08, fill: { color: C.ink }, line: { color: C.ink } });
  slide.addText('SHARED: IDENTITY  |  PARTNER SCOPE  |  AUDIT', { x: 4.82, y: 6.13, w: 3.7, h: 0.18, margin: 0, align: 'center', fontSize: 10.5, bold: true, color: C.white });
  addNotes(slide, [
    'Use this as the click-path for a live demo after authentication. The sequence is Roadmap, Specialization, Solution Build, Enablement, then Admin reporting.',
    'The architectural decision was to share partner context and audit behavior rather than building isolated microsites.',
  ]);
}

// 8. Business content image
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'The portal embeds the actual Microsoft transformation story', 'High-fidelity source material is paired with actionable partner planning.', 8);
  slide.addImage({ path: A.platform, x: 0.7, y: 1.55, w: 8.05, h: 4.53 });
  slide.addShape(pptx.ShapeType.rect, { x: 8.95, y: 1.55, w: 3.7, h: 4.53, fill: { color: C.white }, line: { color: C.line }, shadow: makeShadow() });
  slide.addText('From content to action', { x: 9.3, y: 1.95, w: 2.8, h: 0.35, margin: 0, fontSize: 18, bold: true, color: C.ink });
  const beats = [
    ['Discover', 'Source slides and speaker notes are extracted.'],
    ['Curate', 'Only traceable facts and original diagrams are used.'],
    ['Connect', 'Content is mapped to partner conversations and priorities.'],
    ['Execute', 'The same workspace captures owners, dates and progress.'],
  ];
  beats.forEach((beat, index) => addStep(slide, index + 1, beat[0], beat[1], 9.3, 2.62 + index * 0.78, 2.9, [C.blue, C.violet, C.teal, C.coral][index]));
  addPill(slide, 'SOURCE-ALIGNED, NOT AI-INVENTED', 9.45, 6.18, 2.75, C.ink, C.mint);
  addNotes(slide, [
    'A recurring product decision was to use the original diagrams for complex strategy, then add short, actionable context around them.',
    'Copilot was asked to extract page text and speaker notes first, and to avoid inventing facts or targets that were not in source material.',
  ]);
}

// 9. Specialization and build
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  title(slide, 'Demo 3 — Readiness becomes measurable execution', 'Specialization evidence, engineering skilling and solution milestones move together.', 9);
  slide.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.5, w: 11.95, h: 2.28, fill: { color: C.dark }, line: { color: C.dark }, shadow: makeShadow() });
  slide.addImage({ path: A.engineerSteps, x: 0.95, y: 1.83, w: 11.45, h: 2.68, sizing: { type: 'contain', w: 11.45, h: 1.7 } });
  addCard(slide, 0.7, 4.28, 3.75, 1.55, 'Specialization gates', 'SPD, performance and certification checks unlock audit readiness. Progress is calculated from one shared model.', C.blue, C.paper);
  addCard(slide, 4.78, 4.28, 3.75, 1.55, 'Frontier engineers', 'Five engineers complete certifications, project-ready learning and engineering assessments with evidence.', C.violet, C.paper);
  addCard(slide, 8.86, 4.28, 3.79, 1.55, 'Solution build linkage', 'Prioritized offerings flow into milestones, files, win cases and executive progress views.', C.teal, C.paper);
  slide.addText('One progress model, multiple executive views.', { x: 4.3, y: 6.28, w: 4.7, h: 0.3, margin: 0, align: 'center', fontSize: 13, bold: true, color: C.ink });
  addNotes(slide, [
    'Live demo: show that audit date is disabled until the prerequisite checks are complete. Explain that legacy null values are normalized so progress never displays NaN.',
    'Then move to Solution Build and show how a prioritized offering carries a stable roadmap record ID into execution.',
  ]);
}

// 10. Architecture
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'Production architecture — simple, explicit, supportable', 'A small number of well-defined components kept the deployment understandable.', 10);
  const nodes = [
    ['Browser', 'MSAL + responsive UI', 0.72, 2.25, C.blue],
    ['Microsoft Entra ID', 'Identity tokens + JWKS', 3.12, 1.35, C.violet],
    ['Caddy', 'HTTPS + reverse proxy', 3.12, 3.55, C.teal],
    ['Node.js / Express', 'APIs + authorization', 6.0, 3.55, C.coral],
    ['MySQL', 'Tenant data + audit', 9.1, 3.55, C.gold],
    ['Protected files', 'PDFs, evidence, reports', 9.1, 1.35, C.navy],
  ];
  nodes.forEach((n) => addCard(slide, n[2], n[3], 2.3, 1.22, n[0], n[1], n[4], C.white));
  slide.addShape(pptx.ShapeType.line, { x: 3.02, y: 3.63, w: 0.1, h: 0, line: { color: C.blue, width: 2, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 5.42, y: 3.63, w: 0.56, h: 0, line: { color: C.teal, width: 2, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 8.3, y: 3.63, w: 0.78, h: 0, line: { color: C.coral, width: 2, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 7.75, y: 2.53, w: 1.33, h: 1.02, flipV: true, line: { color: C.navy, width: 1.7, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 3.2, y: 2.57, w: 0.95, h: 0.88, flipV: true, line: { color: C.violet, width: 1.7, beginArrowType: 'triangle', endArrowType: 'triangle' } });
  slide.addText('HTTPS', { x: 2.55, y: 3.3, w: 0.52, h: 0.17, margin: 0, fontSize: 8.5, color: C.gray, align: 'center' });
  slide.addText('token', { x: 3.5, y: 2.75, w: 0.5, h: 0.17, margin: 0, fontSize: 8.5, color: C.gray, align: 'center' });
  slide.addText('protected file', { x: 8.05, y: 2.72, w: 0.9, h: 0.17, margin: 0, fontSize: 8.5, color: C.gray, align: 'center' });
  slide.addShape(pptx.ShapeType.roundRect, { x: 4.3, y: 5.45, w: 4.8, h: 0.8, rectRadius: 0.05, fill: { color: C.ink }, line: { color: C.ink } });
  slide.addText('Azure Linux VM  |  systemd  |  loopback port 8093', { x: 4.62, y: 5.73, w: 4.2, h: 0.22, margin: 0, align: 'center', fontSize: 12, bold: true, color: C.white });
  addPill(slide, 'INTERNET: 80 / 443 ONLY', 4.92, 6.48, 3.55, C.coral, 'FDECEC');
  addNotes(slide, [
    'Walk the request path: browser to Caddy over HTTPS, reverse proxy to Express on loopback, server-side token validation, partner authorization, then parameterized MySQL access.',
    'The application port and MySQL port are not exposed to the Internet.',
  ]);
}

// 11. Security
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  title(slide, 'Security is enforced at every boundary', 'Authentication, authorization and data scope are independent controls.', 11, true);
  const layers = [
    ['1', 'Verify identity', 'Entra signature, audience, issuer and expiry'],
    ['2', 'Load portal account', 'Pending, active or disabled state'],
    ['3', 'Resolve partner scope', 'Server-side assignment, never client trust'],
    ['4', 'Authorize route', 'Partner, distributor or superadmin middleware'],
    ['5', 'Constrain data', 'Partner predicate on every query and mutation'],
  ];
  layers.forEach((layer, index) => {
    const x = 0.85 + index * 2.48;
    const color = [C.blue, C.violet, C.magenta, C.coral, C.teal][index];
    slide.addShape(pptx.ShapeType.hexagon, { x, y: 2.05, w: 1.55, h: 1.35, fill: { color }, line: { color: C.white, transparency: 45 } });
    slide.addText(layer[0], { x, y: 2.45, w: 1.55, h: 0.3, margin: 0, align: 'center', fontSize: 23, bold: true, color: C.white });
    slide.addText(layer[1], { x: x - 0.25, y: 3.7, w: 2.05, h: 0.34, margin: 0, align: 'center', fontSize: 14, bold: true, color: C.white });
    slide.addText(layer[2], { x: x - 0.25, y: 4.2, w: 2.05, h: 0.8, margin: 0, align: 'center', fontSize: 10.5, color: 'B6CAE1' });
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 2.0, y: 5.55, w: 9.3, h: 0.75, rectRadius: 0.05, fill: { color: '102138' }, line: { color: '39516C' } });
  slide.addText('A valid login never grants another partner’s data.', { x: 2.4, y: 5.82, w: 8.5, h: 0.22, margin: 0, align: 'center', fontSize: 16, bold: true, color: '9FE1D5' });
  addNotes(slide, [
    'The central security lesson: never accept partner scope from a normal user request. The server resolves scope from the approved account record.',
    'Every protected file download and every admin API passes through the same authorization boundary.',
  ]);
}

// 12. GitHub to Azure
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  title(slide, 'From GitHub to Azure VM — a gated release path', 'Every deployment should be traceable to a commit and reversible within minutes.', 12);
  const flow = [
    ['Feature branch', 'Small, reviewable change', C.blue],
    ['Pull request', 'Checks, screenshots, security review', C.violet],
    ['Release artifact', 'Commit SHA + locked dependencies', C.magenta],
    ['VM staging', 'Upload to isolated release directory', C.coral],
    ['Activate', 'systemd restart + Caddy validation', C.gold],
    ['Verify / rollback', 'Health, fingerprint, previous release', C.teal],
  ];
  flow.forEach((item, index) => {
    const x = 0.65 + index * 2.08;
    slide.addShape(pptx.ShapeType.roundRect, { x, y: 2.1, w: 1.72, h: 1.22, rectRadius: 0.04, fill: { color: item[2] }, line: { color: C.white, width: 1 } });
    if (index < flow.length - 1) slide.addShape(pptx.ShapeType.chevron, { x: x + 1.77, y: 2.5, w: 0.28, h: 0.42, fill: { color: C.line }, line: { color: C.line } });
    slide.addText(String(index + 1), { x: x + 0.05, y: 2.48, w: 0.35, h: 0.2, margin: 0, fontSize: 13, bold: true, color: C.white });
    slide.addText(item[0], { x: x + 0.32, y: 2.38, w: 1.26, h: 0.38, margin: 0, align: 'center', fontSize: 11, bold: true, color: C.white });
    slide.addText(item[1], { x: x - 0.02, y: 3.65, w: 1.85, h: 0.72, margin: 0, align: 'center', fontSize: 10.2, color: C.gray });
  });
  slide.addShape(pptx.ShapeType.rect, { x: 0.8, y: 5.25, w: 11.75, h: 1.0, fill: { color: C.paper }, line: { color: C.line } });
  const controls = ['SSH key / OIDC', 'No secrets in Git', 'Atomic release', 'External health check'];
  controls.forEach((control, index) => addPill(slide, control.toUpperCase(), 1.1 + index * 2.9, 5.56, 2.45, [C.blue, C.violet, C.coral, C.teal][index], [C.ice, C.lilac, 'FDECEC', C.mint][index]));
  addNotes(slide, [
    'The current local deployment script already stages files, installs production dependencies, restarts systemd, validates Caddy and checks health.',
    'The recommended production hardening is SSH key or GitHub OIDC, immutable release directories, a current symlink and automatic rollback after a failed health gate.',
  ]);
}

// 13. Automation and reporting
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  title(slide, 'Automation turned the portal into an operating rhythm', 'Partner content, audit history and executive reporting stay current without manual copy-paste.', 13);
  slide.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.55, w: 5.65, h: 2.87, fill: { color: C.white }, line: { color: C.line }, shadow: makeShadow() });
  slide.addText('10 / 10', { x: 1.1, y: 1.95, w: 2.1, h: 0.75, margin: 0, fontSize: 45, bold: true, color: C.blue });
  slide.addText('partner reports validated and atomically activated', { x: 1.12, y: 2.88, w: 3.7, h: 0.7, margin: 0, fontSize: 16, bold: true, color: C.ink });
  addPill(slide, 'FIXED MAPPING', 1.1, 3.72, 1.4, C.blue, C.ice);
  addPill(slide, 'HTML CHECK', 2.7, 3.72, 1.35, C.violet, C.lilac);
  addPill(slide, 'SHA-256', 4.25, 3.72, 1.15, C.teal, C.mint);
  addCard(slide, 0.7, 4.68, 5.65, 1.35, 'SPD / ASP weekly synchronization', 'Copy Unicode source names into ASCII staging, upload the complete set, keep the previous version on failure, and prune old backups safely.', C.blue, C.white);
  const pipeline = [
    ['MON 09:00', 'Capture baseline', C.violet],
    ['DURING WEEK', 'Record auditable changes', C.blue],
    ['ON DEMAND', 'Generate partner or global report', C.coral],
    ['PDF', 'Archive executive delta', C.teal],
  ];
  pipeline.forEach((item, index) => {
    const y = 1.58 + index * 1.18;
    slide.addShape(pptx.ShapeType.roundRect, { x: 7.0, y, w: 1.65, h: 0.72, rectRadius: 0.06, fill: { color: item[2] }, line: { color: item[2] } });
    slide.addText(item[0], { x: 7.12, y: y + 0.23, w: 1.4, h: 0.18, margin: 0, align: 'center', fontSize: 10, bold: true, color: C.white });
    slide.addText(item[1], { x: 9.05, y: y + 0.12, w: 2.85, h: 0.4, margin: 0, fontSize: 15, bold: true, color: C.ink });
    if (index < pipeline.length - 1) slide.addShape(pptx.ShapeType.line, { x: 7.82, y: y + 0.72, w: 0, h: 0.46, line: { color: C.line, width: 2, endArrowType: 'triangle' } });
  });
  addPill(slide, 'HONG KONG TIME', 8.9, 6.0, 2.2, C.ink, C.mint);
  addNotes(slide, [
    'The SPD/ASP sync is deliberately strict: exactly ten expected files, no duplicates, valid HTML and a fixed partner mapping. The old set remains live if any validation fails.',
    'Weekly reporting compares current state with the Monday 09:00 HKT snapshot and includes only new, changed or completed work.',
  ]);
}

// 14. Lessons
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  title(slide, 'What we learned building with Copilot', 'The fastest path was disciplined evidence, not faster typing.', 14);
  const lessons = [
    ['Prompt for behavior', 'Describe the user, rule and proof — not just the visual change.', C.blue],
    ['Validate immediately', 'The first executable check follows the first substantive edit.', C.violet],
    ['Use stable IDs', 'Never delete or relate records by array position or display order.', C.coral],
    ['Trust the server', 'Tenant, role and file access are always server-enforced.', C.teal],
    ['Deploy atomically', 'A successful upload is not a successful release.', C.gold],
    ['Keep a recovery path', 'Backups, hashes, snapshots and previous releases are product features.', C.ink],
  ];
  lessons.forEach((lesson, index) => {
    const x = 0.75 + (index % 3) * 4.15;
    const y = 1.6 + Math.floor(index / 3) * 2.35;
    addCard(slide, x, y, 3.75, 1.85, lesson[0], lesson[1], lesson[2], index < 3 ? C.paper : C.white);
  });
  slide.addText('Copilot accelerates engineering judgment; it does not replace it.', { x: 2.1, y: 6.45, w: 9.1, h: 0.35, margin: 0, align: 'center', fontSize: 17, bold: true, color: C.ink });
  addNotes(slide, [
    'Use the real production incidents as examples: protected PDF previews, draft data selection, legacy IDs, CSS rule precedence and deployment quoting.',
    'Each issue became a reusable prompt pattern and a stronger engineering control.',
  ]);
}

// 15. Close
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  slide.addText('THE REPEATABLE PLAYBOOK', { x: 0.72, y: 0.72, w: 3.8, h: 0.25, margin: 0, fontSize: 10, bold: true, charSpacing: 1.5, color: '9FE1D5' });
  slide.addText('Start with one real workflow.\nShip it safely.\nScale the pattern.', { x: 0.72, y: 1.28, w: 5.3, h: 2.2, margin: 0, fontSize: 32, bold: true, color: C.white, breakLine: false });
  slide.addText('Partner next steps', { x: 0.75, y: 4.05, w: 2.2, h: 0.3, margin: 0, fontSize: 17, bold: true, color: '9FE1D5' });
  slide.addText([
    { text: 'Select one operational partner process', options: { bullet: true, breakLine: true } },
    { text: 'Write acceptance criteria and a secure data boundary', options: { bullet: true, breakLine: true } },
    { text: 'Build with the locate–edit–validate loop', options: { bullet: true, breakLine: true } },
    { text: 'Deploy through a gated, reversible release path', options: { bullet: true } },
  ], { x: 0.8, y: 4.55, w: 4.7, h: 1.45, margin: 0.02, fontSize: 13, color: 'D7E4F3', paraSpaceAfterPt: 10 });
  addBrowser(slide, A.loginHero, 6.2, 0.85, 6.45, 3.63, 'production portal');
  slide.addShape(pptx.ShapeType.roundRect, { x: 6.2, y: 4.85, w: 6.45, h: 1.3, rectRadius: 0.06, fill: { color: '102138' }, line: { color: '39516C' } });
  slide.addText('LIVE DEMO', { x: 6.6, y: 5.17, w: 1.3, h: 0.22, margin: 0, fontSize: 10, bold: true, charSpacing: 1.3, color: '9FE1D5' });
  slide.addText('gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com', { x: 6.5, y: 5.55, w: 5.75, h: 0.28, margin: 0, fontFace: 'Consolas', fontSize: 10.8, color: C.white, fit: 'shrink' });
  addFooter(slide, 15, true);
  addNotes(slide, [
    'Close by inviting partners to select one real workflow for a guided lab. The goal is not to reproduce this exact portal, but to reproduce the engineering method.',
    'Suggested Q&A transition: Which operational process in your organization has the clearest user, data boundary and measurable outcome?',
  ]);
}

const output = path.join(root, 'Partner_Portal_Copilot_Azure_Executive_Demo_EN.pptx');
pptx.writeFile({ fileName: output });
