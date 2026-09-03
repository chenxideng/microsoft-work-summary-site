const fs = require('fs');
const path = require('path');
const pptxgen = require('pptxgenjs');

const root = path.resolve(__dirname, '..');
const outputDirectory = path.join(root, 'assets', 'resources');

const colors = {
  ink: '102A43',
  muted: '526579',
  blue: '0067B8',
  violet: '5B5FC7',
  green: '008575',
  paleBlue: 'EAF5FF',
  paleViolet: 'F1F0FF',
  paleGreen: 'EAF8F4',
  line: 'D6E9FB',
  white: 'FFFFFF',
  canvas: 'F7FBFF'
};

const decks = [
  {
    file: 'microsoft-365-copilot-partner-conversation.pptx',
    product: 'Microsoft 365 Copilot',
    eyebrow: 'AI IN THE FLOW OF WORK',
    promise: 'Bring AI into everyday work while keeping people in control of the outcome.',
    audience: 'Business and IT leaders exploring productivity, adoption, and governed AI at work.',
    pillars: [
      ['Work where people already work', 'Use familiar Microsoft 365 experiences as the starting point for AI-assisted work.'],
      ['Ground responses in work context', 'Connect the conversation to the organization’s permissions, content, and business context.'],
      ['Pair deployment with adoption', 'Prioritize role-based scenarios, change management, measurement, and responsible use.']
    ],
    scenarios: [
      ['Meetings', 'Prepare, capture decisions, and turn discussion into action.'],
      ['Content', 'Draft, summarize, and improve documents and presentations.'],
      ['Communication', 'Triage information and shape clear responses faster.'],
      ['Knowledge', 'Find and synthesize relevant organizational context.']
    ],
    questions: ['Which roles lose the most time to information overload?', 'Which repeatable workflows are suitable for a focused pilot?', 'What data, identity, and adoption controls must be ready first?'],
    next: ['Select two priority personas', 'Choose three measurable scenarios', 'Confirm readiness and governance', 'Run a focused adoption pilot']
  },
  {
    file: 'copilot-studio-partner-conversation.pptx',
    product: 'Microsoft Copilot Studio',
    eyebrow: 'BUILD AND EXTEND AGENTS',
    promise: 'Create agents for business processes and connect them to trusted knowledge and actions.',
    audience: 'Business and technology teams seeking a governed path from agent idea to deployment.',
    pillars: [
      ['Start from a business outcome', 'Frame the agent around a user, a workflow, and a measurable result.'],
      ['Ground and connect', 'Use approved knowledge sources, tools, and actions that support the scenario.'],
      ['Operate with governance', 'Plan ownership, testing, access, analytics, and lifecycle controls from the outset.']
    ],
    scenarios: [
      ['Employee service', 'Answer common questions and guide employees through internal processes.'],
      ['Customer support', 'Help users find answers and complete supported service actions.'],
      ['Sales assistance', 'Prepare account context and support repeatable seller workflows.'],
      ['Operations', 'Coordinate knowledge and actions across structured business processes.']
    ],
    questions: ['What task should the agent complete, not only explain?', 'Which systems and knowledge sources must it use?', 'Where is human review or escalation required?'],
    next: ['Define one bounded use case', 'Map knowledge and actions', 'Design safety and escalation', 'Prototype, test, and measure']
  },
  {
    file: 'microsoft-fabric-partner-conversation.pptx',
    product: 'Microsoft Fabric',
    eyebrow: 'UNIFIED DATA AND ANALYTICS',
    promise: 'Connect data, analytics, and AI work around a unified, governed foundation.',
    audience: 'Data, analytics, and business leaders modernizing fragmented data and insight workflows.',
    pillars: [
      ['Unify the data journey', 'Connect ingestion, engineering, data science, real-time intelligence, and BI conversations.'],
      ['Reduce handoffs', 'Create a shared operating model for teams working across data and analytics disciplines.'],
      ['Govern the foundation', 'Make security, lineage, quality, and ownership part of the platform discussion.']
    ],
    scenarios: [
      ['Executive insight', 'Create trusted performance views with shared measures and context.'],
      ['Data modernization', 'Consolidate fragmented pipelines and analytical workloads.'],
      ['Real-time operations', 'Use streaming signals to support timely decisions and action.'],
      ['AI-ready data', 'Prepare governed data products that can support AI scenarios.']
    ],
    questions: ['Where do data handoffs and duplication slow decisions today?', 'Which analytical products need a shared source of truth?', 'What governance requirements define a trusted platform?'],
    next: ['Map priority data products', 'Identify platform consolidation', 'Define governance ownership', 'Deliver one measurable workload']
  },
  {
    file: 'microsoft-foundry-partner-conversation.pptx',
    product: 'Microsoft Foundry',
    eyebrow: 'BUILD AND OPERATE AI APPLICATIONS',
    promise: 'Move AI applications and agents from experimentation into a governed engineering lifecycle.',
    audience: 'Technology leaders and engineering teams building production AI applications and agents.',
    pillars: [
      ['Choose for the workload', 'Align models, tools, data, and architecture to the scenario and operating constraints.'],
      ['Engineer for quality', 'Use evaluation, tracing, testing, and observability to improve application behavior.'],
      ['Design for production', 'Address identity, networking, safety, cost, and lifecycle operations before scale.']
    ],
    scenarios: [
      ['Knowledge agents', 'Ground responses in enterprise knowledge with controlled retrieval.'],
      ['Process agents', 'Coordinate tools and actions across multi-step business workflows.'],
      ['AI applications', 'Embed model capabilities into secure customer and employee experiences.'],
      ['Evaluation and operations', 'Measure quality, monitor behavior, and improve releases over time.']
    ],
    questions: ['What business outcome and quality bar define success?', 'Which data, tools, and model capabilities are required?', 'How will the team evaluate, observe, and operate the solution?'],
    next: ['Define architecture and quality bar', 'Build a traced prototype', 'Evaluate against test data', 'Prepare security and operations']
  }
];

function addFooter(slide, product, page) {
  slide.addText(`${product}  |  Partner conversation deck`, { x: 0.65, y: 6.85, w: 5.4, h: 0.22, fontFace: 'Aptos', fontSize: 9.5, color: colors.muted, margin: 0 });
  slide.addText(String(page).padStart(2, '0'), { x: 12.03, y: 6.84, w: 0.65, h: 0.22, fontFace: 'Aptos', fontSize: 10, bold: true, color: colors.blue, align: 'right', margin: 0 });
}

function addTitle(slide, eyebrow, title, lead) {
  slide.addText(eyebrow, { x: 0.65, y: 0.5, w: 5.6, h: 0.25, fontFace: 'Aptos', fontSize: 10, bold: true, color: colors.blue, charSpacing: 1.2, margin: 0 });
  slide.addText(title, { x: 0.65, y: 0.9, w: 11.9, h: 0.65, fontFace: 'Aptos Display', fontSize: 31, bold: true, color: colors.ink, margin: 0, breakLine: false, fit: 'shrink' });
  if (lead) slide.addText(lead, { x: 0.65, y: 1.63, w: 11.3, h: 0.55, fontFace: 'Aptos', fontSize: 15, color: colors.muted, margin: 0, breakLine: false, fit: 'shrink' });
}

function addCard(slide, x, y, w, h, index, title, body, fill) {
  slide.addShape('roundRect', { x, y, w, h, rectRadius: 0.08, fill: { color: fill }, line: { color: colors.line, width: 1 } });
  slide.addText(index, { x: x + 0.22, y: y + 0.2, w: 0.44, h: 0.36, fontFace: 'Aptos', fontSize: 12, bold: true, color: colors.white, align: 'center', valign: 'mid', margin: 0, fill: { color: colors.blue } });
  slide.addText(title, { x: x + 0.22, y: y + 0.75, w: w - 0.44, h: 0.48, fontFace: 'Aptos Display', fontSize: 18, bold: true, color: colors.ink, margin: 0, fit: 'shrink' });
  slide.addText(body, { x: x + 0.22, y: y + 1.32, w: w - 0.44, h: h - 1.55, fontFace: 'Aptos', fontSize: 13, color: colors.ink, breakLine: false, valign: 'top', margin: 0, fit: 'shrink' });
}

function createDeck(data) {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Partner Frontier Transformation';
  pptx.subject = 'Partner product conversation resource';
  pptx.title = `${data.product} Partner Conversation`;
  pptx.company = 'Partner Frontier Transformation';
  pptx.lang = 'en-US';
  pptx.theme = {
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    lang: 'en-US'
  };

  let slide = pptx.addSlide();
  slide.background = { color: colors.canvas };
  slide.addShape('rect', { x: 0, y: 0, w: 4.1, h: 7.5, fill: { color: colors.paleBlue }, line: { transparency: 100 } });
  slide.addShape('rect', { x: 4.1, y: 0, w: 4.6, h: 7.5, fill: { color: colors.paleViolet }, line: { transparency: 100 } });
  slide.addShape('rect', { x: 8.7, y: 0, w: 4.63, h: 7.5, fill: { color: colors.paleGreen }, line: { transparency: 100 } });
  slide.addText(data.eyebrow, { x: 0.72, y: 0.7, w: 5.6, h: 0.3, fontFace: 'Aptos', fontSize: 11, bold: true, color: colors.blue, charSpacing: 1.5, margin: 0 });
  slide.addText(data.product, { x: 0.72, y: 1.3, w: 8.6, h: 1.25, fontFace: 'Aptos Display', fontSize: 42, bold: true, color: colors.ink, margin: 0, fit: 'shrink' });
  slide.addText(data.promise, { x: 0.72, y: 2.85, w: 7.6, h: 1.25, fontFace: 'Aptos', fontSize: 23, color: colors.violet, bold: true, margin: 0, fit: 'shrink' });
  slide.addShape('roundRect', { x: 9.42, y: 1.12, w: 2.7, h: 2.7, rectRadius: 0.15, fill: { color: colors.white }, line: { color: colors.line, width: 1.2 } });
  slide.addShape('ellipse', { x: 10.29, y: 1.63, w: 0.96, h: 0.96, fill: { color: colors.blue }, line: { transparency: 100 } });
  slide.addShape('ellipse', { x: 10.64, y: 2.02, w: 0.96, h: 0.96, fill: { color: colors.violet, transparency: 10 }, line: { transparency: 100 } });
  slide.addText('PRODUCT\nCONVERSATION', { x: 9.78, y: 3.05, w: 1.98, h: 0.48, fontFace: 'Aptos', fontSize: 9.5, bold: true, color: colors.ink, align: 'center', valign: 'mid', margin: 0 });
  slide.addText('Prepared for partner-led discovery and solution conversations', { x: 0.72, y: 5.85, w: 7.3, h: 0.6, fontFace: 'Aptos', fontSize: 13.5, color: colors.muted, margin: 0 });
  addFooter(slide, data.product, 1);

  slide = pptx.addSlide();
  slide.background = { color: colors.white };
  addTitle(slide, 'THE CUSTOMER OPPORTUNITY', 'A focused product conversation', data.audience);
  data.pillars.forEach((pillar, index) => addCard(slide, 0.65 + index * 4.15, 2.45, 3.78, 3.05, `0${index + 1}`, pillar[0], pillar[1], [colors.paleBlue, colors.paleViolet, colors.paleGreen][index]));
  addFooter(slide, data.product, 2);

  slide = pptx.addSlide();
  slide.background = { color: colors.canvas };
  addTitle(slide, 'THE MICROSOFT AI PLATFORM', 'Position the product in a connected platform story', 'Lead with the customer outcome, then show how the product connects to context, applications, Azure, and security.');
  slide.addShape('roundRect', { x: 0.65, y: 2.35, w: 12.03, h: 4.2, rectRadius: 0.08, fill: { color: colors.white }, line: { color: colors.line, width: 1 } });
  const platformNodes = [
    ['Microsoft 365\nCopilot', 1.0, 3.05, 1.8, 1.2, colors.paleBlue],
    ['Copilot Studio', 3.05, 2.72, 2.0, 0.82, colors.paleViolet],
    ['Microsoft\nFabric', 3.05, 4.0, 2.0, 1.05, colors.paleGreen],
    ['Microsoft\nFoundry', 5.3, 4.0, 2.0, 1.05, colors.paleViolet],
    ['Microsoft IQ', 5.3, 2.72, 2.0, 0.82, colors.canvas],
    ['Microsoft Azure', 2.15, 5.45, 5.95, 0.55, colors.paleBlue]
  ];
  platformNodes.forEach(([label, x, y, w, h, fill]) => {
    slide.addShape('roundRect', { x, y, w, h, rectRadius: 0.06, fill: { color: fill }, line: { color: colors.line, width: 1 } });
    slide.addText(label, { x: x + 0.1, y: y + 0.1, w: w - 0.2, h: h - 0.2, fontFace: 'Aptos', fontSize: 13, bold: true, color: colors.ink, align: 'center', valign: 'mid', margin: 0, fit: 'shrink' });
  });
  slide.addText('SECURITY', { x: 3.43, y: 6.14, w: 3.35, h: 0.25, fontFace: 'Aptos', fontSize: 9, bold: true, color: colors.blue, align: 'center', charSpacing: 1.2, margin: 0 });
  slide.addText('Conversation sequence', { x: 8.85, y: 2.75, w: 2.9, h: 0.35, fontFace: 'Aptos Display', fontSize: 19, bold: true, color: colors.ink, margin: 0 });
  const sequence = ['Start with ambition', 'Connect trusted context', 'Build or extend', 'Operate on Azure', 'Secure every layer'];
  slide.addText(sequence.map((text, index) => ({ text, options: { bullet: { type: 'number', startAt: index + 1 }, breakLine: index < sequence.length - 1 } })), { x: 8.9, y: 3.25, w: 3.05, h: 2.05, fontFace: 'Aptos', fontSize: 14, color: colors.muted, breakLine: false, valign: 'top', paraSpaceAfterPt: 10, margin: 0.04 });
  addFooter(slide, data.product, 3);

  slide = pptx.addSlide();
  slide.background = { color: colors.white };
  addTitle(slide, 'SCENARIO STARTERS', 'Four ways to open the discussion', 'Use scenarios to test relevance. Validate the workflow, user, data, action, and measurable result before choosing technology.');
  data.scenarios.forEach((scenario, index) => {
    const x = index % 2 === 0 ? 0.65 : 6.83;
    const y = index < 2 ? 2.35 : 4.55;
    slide.addShape('roundRect', { x, y, w: 5.85, h: 1.75, rectRadius: 0.08, fill: { color: index % 3 === 0 ? colors.paleBlue : index % 3 === 1 ? colors.paleViolet : colors.paleGreen }, line: { color: colors.line, width: 1 } });
    slide.addText(`0${index + 1}`, { x: x + 0.25, y: y + 0.28, w: 0.56, h: 0.35, fontFace: 'Aptos', fontSize: 12, bold: true, color: colors.blue, margin: 0 });
    slide.addText(scenario[0], { x: x + 0.95, y: y + 0.26, w: 4.5, h: 0.38, fontFace: 'Aptos Display', fontSize: 18, bold: true, color: colors.ink, margin: 0 });
    slide.addText(scenario[1], { x: x + 0.95, y: y + 0.78, w: 4.45, h: 0.62, fontFace: 'Aptos', fontSize: 12.5, color: colors.muted, valign: 'top', margin: 0, fit: 'shrink' });
  });
  addFooter(slide, data.product, 4);

  slide = pptx.addSlide();
  slide.background = { color: colors.canvas };
  addTitle(slide, 'MOVE TO THE NEXT CONVERSATION', 'Discovery questions and a practical next step', 'Close with a bounded action that gives the customer and partner enough evidence to decide what comes next.');
  slide.addShape('roundRect', { x: 0.65, y: 2.35, w: 5.6, h: 3.9, rectRadius: 0.08, fill: { color: colors.white }, line: { color: colors.line, width: 1.4 } });
  slide.addText('Ask', { x: 0.95, y: 2.72, w: 1, h: 0.4, fontFace: 'Aptos Display', fontSize: 21, bold: true, color: colors.blue, margin: 0 });
  data.questions.forEach((question, index) => {
    slide.addText(`0${index + 1}`, { x: 0.95, y: 3.45 + index * 0.78, w: 0.38, h: 0.28, fontFace: 'Aptos', fontSize: 10, bold: true, color: colors.violet, margin: 0 });
    slide.addText(question, { x: 1.5, y: 3.37 + index * 0.78, w: 4.2, h: 0.5, fontFace: 'Aptos', fontSize: 13, color: colors.ink, margin: 0, fit: 'shrink' });
  });
  slide.addShape('roundRect', { x: 6.58, y: 2.35, w: 6.1, h: 3.9, rectRadius: 0.08, fill: { color: colors.paleBlue }, line: { color: colors.line, width: 1 } });
  slide.addText('Act', { x: 6.9, y: 2.72, w: 1, h: 0.4, fontFace: 'Aptos Display', fontSize: 21, bold: true, color: colors.green, margin: 0 });
  data.next.forEach((action, index) => {
    const x = 6.92 + (index % 2) * 2.7;
    const y = 3.4 + Math.floor(index / 2) * 1.15;
    slide.addShape('roundRect', { x, y, w: 2.45, h: 0.9, rectRadius: 0.06, fill: { color: colors.white }, line: { color: colors.line, width: 1 } });
    slide.addText(`${index + 1}`, { x: x + 0.18, y: y + 0.22, w: 0.3, h: 0.25, fontFace: 'Aptos', fontSize: 10, bold: true, color: colors.blue, margin: 0 });
    slide.addText(action, { x: x + 0.56, y: y + 0.14, w: 1.68, h: 0.58, fontFace: 'Aptos', fontSize: 11.5, bold: true, color: colors.ink, valign: 'top', margin: 0, fit: 'shrink' });
  });
  addFooter(slide, data.product, 5);

  return pptx.writeFile({ fileName: path.join(outputDirectory, data.file) });
}

async function main() {
  fs.mkdirSync(outputDirectory, { recursive: true });
  await Promise.all(decks.map(createDeck));
  console.log(`Generated ${decks.length} decks in ${outputDirectory}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});