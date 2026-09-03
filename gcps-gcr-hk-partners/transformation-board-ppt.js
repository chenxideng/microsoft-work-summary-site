const pptxgen = require('pptxgenjs');

const STAGES = [
  ['listen', 'Listen & Consult', 'Frontier\nTransformation'],
  ['inspire', 'Inspire & Design', 'Win business and technical\ndecisions; define service scope'],
  ['empower', 'Empower & Achieve', 'Validate delivery, gain customer\ncommitment, create delivery plan'],
  ['realize', 'Realize Value', 'Drive deployment,\naccelerate value realization'],
  ['manage', 'Manage & Optimize', 'Manage agent adoption,\nfocus on business expansion']
];

const TOPICS = [
  ['human-workflows', 'Integrate AI into human\nambition and workflows', 'Frontier', 'AI in the flow of human ambition'],
  ['innovation-agents', 'Achieve ubiquitous innovation\nby building agents', 'Frontier', 'Ubiquitous Innovation'],
  ['agent-intelligence', 'Amplify the intelligence\nlevel of agents', 'Frontier', 'Amplify your intelligence'],
  ['trusted-platform', 'Build a trusted and\nsecure AI platform', 'Frontier', 'Establish a trusted and secure platform for AI'],
  ['ai-productivity', 'Provide AI-ready productivity & security\nfor every employee', 'Core', 'AI-ready productivity & security for every employee'],
  ['agentic-processes', 'Make business processes\nagentic', 'Core', 'Agentify your business processes'],
  ['governed-data', 'Build a unified, governable data\nand AI foundation', 'Core', 'Build a unified, governed data and AI estate'],
  ['modernize-it', 'Modernize IT assets\nwith confidence', 'Core', 'Modernize with confidence']
];

const EXIT_CRITERIA = [
  'Uncover problems through conversation\nand identify conversation topics and\nqualified opportunities',
  'Complete conversations to validate value\nand rapidly form solutions',
  'Reach customer agreement and lock in\ncommitted opportunities',
  'Accelerate scaling and business value\ndelivery',
  'Initiate new customer topics and\nworkloads'
];

const COLORS = {
  ink:'172B4D', blue:'2F5DA8', cyan:'31C4C8', line:'C8D8DE', white:'FFFFFF',
  paper:'FBFDFD', green:'D8ECE5', greenInk:'173E37', paleBlue:'DBE5F2', blueInk:'243B5B',
  priority:'D13438', priorityFill:'FFF4CE', muted:'526579', star:'3678D3'
};

function svgData(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function headerGradient() {
  return svgData('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="120"><defs><linearGradient id="g"><stop stop-color="#3474c5"/><stop offset=".5" stop-color="#183b68"/><stop offset="1" stop-color="#37cdd0"/></linearGradient></defs><rect width="1200" height="120" fill="url(#g)"/></svg>');
}

function safeBoard(offering, index) {
  const board = offering.progress?.board || {};
  const topic = TOPICS.find(([, , , conversation]) => conversation === offering.conversation)?.[0] || 'human-workflows';
  const color = String(board.color || '').toLowerCase();
  return {
    stage:STAGES.some(([key]) => key === board.stage) ? board.stage : 'listen',
    topic,
    color:color === '#dbe5f2' ? '#dbe5f2' : '#d8ece5',
    order:Number(board.order) || index
  };
}

function addText(slide, text, options) {
  slide.addText(text, { fontFace:'Aptos', margin:0.02, breakLine:false, fit:'shrink', ...options });
}

function offerProfile(offering, partner) {
  const name = offering.offeringName || offering.roadmapOfferingName || 'Unnamed Offering';
  const titleSearch = name.toLowerCase();
  const hasWorkloadSignal = /ai|agent|copilot|fabric|data|sql|security|soc|defender|purview|sentinel|identity|migration|modern|azure|cloud|architect|managed|finops/.test(titleSearch);
  const search = `${titleSearch} ${hasWorkloadSignal ? '' : offering.solutionArea || ''}`.toLowerCase();
  const owner = offering.spsaAssigned || 'PSA to be assigned';
  const common = {
    name,
    owner,
    revenue:['Fixed-fee discovery and architecture','Implementation services','Microsoft consumption and license attach','Managed-service expansion'],
    milestones:[
      'Q1 FY27  Package scope, architecture and success measures',
      'Q2 FY27  Validate first customer workload and production controls',
      'Q3 FY27  Publish reusable assets; land three customer wins',
      'Q4 FY27  Scale delivery and attach managed operations'
    ]
  };
  if (/security|soc|defender|purview|sentinel|identity|secure/.test(search)) return {
    ...common,
    practice:'Security, Identity & Responsible AI',
    concept:`${name} secures the AI and cloud estate before scale. It combines Zero Trust identity, data-security posture, threat protection and cloud-native SIEM with policy-as-code and auditable controls. Differentiation comes from one operating model across users, agents, data and infrastructure instead of disconnected point assessments.`,
    architecture:['Users / agents','Identity + policy','Data + threat signals','SIEM / SOAR','SOC response loop'],
    licenses:[['Microsoft Entra ID P2','Conditional Access, workload identity and lifecycle'],['Microsoft Purview','Classification, DLP, audit and DSPM for AI'],['Microsoft Defender XDR','Cross-domain prevention, detection and response'],['Microsoft Sentinel','Cloud-native SIEM, automation and hunting'],['Microsoft Defender for Cloud','CSPM, workload protection and regulatory posture']],
    services:[['Threat model & control baseline',`${partner} Security Practice`],['Identity and data-policy design',`${partner} Security Practice`],['Defender / Sentinel integration',`${partner} Cloud Security`],['Detection engineering and validation',`${partner} Managed Security`],['Agentic SOC transition',`${partner} Managed Security`]],
    revenue:['Workshop and secure-AI assessment','Security implementation and license attach','Sentinel ingestion / Azure consumption','Managed SOC and posture MRR']
  };
  if (/fabric|data|sql|analytics|govern|power bi|onelake/.test(search) && !/migration|modern/.test(search)) return {
    ...common,
    practice:'Data, Analytics & AI',
    concept:`${name} creates a governed data product that is ready for analytics and AI. OneLake medallion zones, semantic models and Purview lineage separate ingestion from consumption while preserving business definitions. Differentiation is a single governed foundation that serves Power BI, operational applications and grounded AI without duplicating data pipelines.`,
    architecture:['Sources','Fabric pipelines','OneLake medallion','Semantic / AI models','Power BI + agents'],
    licenses:[['Microsoft Fabric capacity','Lakehouse, warehouse, pipelines and real-time intelligence'],['OneLake','Unified governed data plane'],['Microsoft Purview','Catalog, lineage, classification and policy'],['Power BI','Semantic models and governed decision experiences'],['Azure AI Foundry / AI Search','Grounded AI over governed enterprise data']],
    services:[['Data estate assessment',`${partner} Data Practice`],['Medallion architecture & ingestion',`${partner} Fabric Engineering`],['Governance and semantic model',`${partner} Data Practice`],['AI grounding and evaluation',`${partner} AI Engineering`],['DataOps, FinOps and managed run',`${partner} Managed Services`]],
    revenue:['Fabric assessment and migration fee','Capacity and Power BI license attach','AI grounding implementation','Managed DataOps / FinOps MRR']
  };
  if (/migration|modern|azure|cloud|architect|landing zone/.test(search)) return {
    ...common,
    practice:'Azure Cloud & Application Modernization',
    concept:`${name} moves prioritized workloads to a policy-governed Azure platform and modernizes only where business value justifies change. Discovery evidence drives a 6R decision, landing-zone controls are deployed as code, and observability plus FinOps gates production. Differentiation is measurable modernization with rollback, security and unit-cost baselines built into delivery.`,
    architecture:['Estate discovery','Azure landing zone','Migrate / containerize','API + data services','Monitor + FinOps'],
    licenses:[['Azure Migrate','Discovery, dependency mapping and business case'],['Azure Arc','Hybrid inventory, policy and operations'],['Azure App Service / AKS','Managed application and container runtime'],['Azure SQL / PostgreSQL','Managed resilient data services'],['Azure Monitor / Defender for Cloud','SLO telemetry, security posture and response']],
    services:[['Portfolio discovery and 6R plan',`${partner} Cloud Advisory`],['Landing zone and network design',`${partner} Azure Engineering`],['Migration factory execution',`${partner} Delivery Practice`],['Application / data modernization',`${partner} App & Data Practice`],['CloudOps and FinOps transition',`${partner} Managed Services`]],
    revenue:['Assessment and business case','Migration / modernization project fee','Azure consumption growth','CloudOps and FinOps MRR']
  };
  if (/microsoft 365 copilot|m365 copilot|adoption|readiness|productivity|quickstart|me5|me7/.test(search)) return {
    ...common,
    practice:'Modern Work, Copilot & Adoption',
    concept:`${name} converts Microsoft 365 Copilot readiness into measurable role-based adoption. It combines identity and data controls, scenario prioritization, Copilot extensibility and telemetry-led change management. Differentiation is an outcome backlog with governed agents and usage evidence, not a one-time enablement workshop or seat deployment.`,
    architecture:['M365 data','Identity + policy','Microsoft 365 Copilot','Agents + actions','Value telemetry'],
    licenses:[['Microsoft 365 E5','Productivity, identity, compliance and security anchor'],['Microsoft 365 Copilot','Role-based AI in the flow of work'],['Copilot Studio','Declarative agents, connectors and actions'],['Microsoft Purview','Data classification, DLP and audit'],['Viva Insights / Copilot Dashboard','Adoption and business-impact measurement']],
    services:[['Readiness and data-risk assessment',`${partner} Modern Work Practice`],['Role / scenario value design',`${partner} Adoption Practice`],['Copilot and agent configuration',`${partner} Copilot Engineering`],['Champion activation and governance',`${partner} Change Practice`],['Usage-to-value managed service',`${partner} Managed Services`]],
    revenue:['Readiness / scenario workshop','Copilot license and CSP margin','Agent extension build services','Adoption managed-service MRR']
  };
  if (/managed|finops|operate|optimization|roi/.test(search)) return {
    ...common,
    practice:'Managed Cloud & AI Operations',
    concept:`${name} establishes a production operating system for cloud and AI workloads. Unified telemetry, SLOs, policy, incident automation and unit economics connect reliability to business value. Differentiation is workload-aware operations that cover model quality, agent actions, data freshness, security and cost rather than infrastructure uptime alone.`,
    architecture:['Workloads & agents','Unified telemetry','Monitor + Sentinel','Automation + ITSM','SRE / FinOps loop'],
    licenses:[['Azure Monitor','Metrics, logs, alerts and workbooks'],['Application Insights','Distributed tracing and application performance'],['Microsoft Sentinel','Security analytics and automation'],['Microsoft Cost Management','Budgets, allocation and optimization'],['Azure Arc / Lighthouse','Scaled multi-environment governance and operations']],
    services:[['Observability and SLO baseline',`${partner} Cloud Operations`],['Runbook and incident automation',`${partner} Managed Services`],['AI quality / safety monitoring',`${partner} AI Engineering`],['FinOps allocation and optimization',`${partner} FinOps Practice`],['Quarterly value and roadmap review',`${partner} Customer Success`]],
    revenue:['Operations transition fee','Per-workload managed-service MRR','Optimization gainshare','Expansion and Azure consumption']
  };
  return {
    ...common,
    practice:'AI, Agents & Frontier Engineering',
    concept:`${name} productizes a secure, grounded AI capability from scenario discovery through production operations. Microsoft Foundry manages models, evaluation and tracing; Copilot Studio provides governed business actions; Fabric and Azure AI Search ground responses in authorized enterprise data. Differentiation is an evidence-led path from prototype to reusable production service with identity, evaluation and operations built in.`,
    architecture:['Experience channels','Agent runtime','Grounding services','Governed data','Evaluation / AgentOps'],
    licenses:[['Microsoft 365 Copilot / Teams','User experience and work surface'],['Copilot Studio','Low-code agents, connectors and actions'],['Microsoft Foundry','Model routing, agent runtime, evaluation and tracing'],['Azure AI Search','Hybrid retrieval, vector index and citations'],['Microsoft Fabric / Purview','Governed data foundation, lineage and policy']],
    services:[['Scenario and value blueprint',`${partner} Frontier Engineering`],['Data grounding and security design',`${partner} Data & Security`],['Agent build, tools and orchestration',`${partner} AI Engineering`],['Evaluation, red-team and release gate',`${partner} AI Engineering`],['AgentOps and adoption managed run',`${partner} Managed Services`]],
    revenue:['Blueprint / workshop fixed fee','Agent MVP and production build','Azure / Copilot consumption','AgentOps managed-service MRR']
  };
}

function addProfileTable(pptx, slide, { x, y, w, title, columns, rows }) {
  const headerHeight = 0.27;
  const rowHeight = 0.265;
  addText(slide, title, { x, y:y - 0.23, w, h:0.16, fontSize:10.5, color:'182B44' });
  slide.addShape(pptx.ShapeType.rect, { x, y, w:w * 0.38, h:headerHeight, fill:{color:'182B44'}, line:{color:'FFFFFF', width:0.8} });
  slide.addShape(pptx.ShapeType.rect, { x:x + w * 0.38, y, w:w * 0.62, h:headerHeight, fill:{color:'182B44'}, line:{color:'FFFFFF', width:0.8} });
  addText(slide, columns[0], { x:x + 0.06, y:y + 0.07, w:w * 0.38 - 0.12, h:0.11, fontSize:8, color:'FFFFFF' });
  addText(slide, columns[1], { x:x + w * 0.38 + 0.06, y:y + 0.07, w:w * 0.62 - 0.12, h:0.11, fontSize:8, color:'FFFFFF' });
  rows.slice(0, 5).forEach((row, index) => {
    const rowY = y + headerHeight + index * rowHeight;
    addText(slide, row[0], { x:x + 0.06, y:rowY + 0.045, w:w * 0.38 - 0.12, h:0.18, fontSize:7.9, bold:true, color:'222222', valign:'mid' });
    addText(slide, row[1], { x:x + w * 0.38 + 0.06, y:rowY + 0.045, w:w * 0.62 - 0.12, h:0.18, fontSize:7.75, color:'454545', valign:'mid' });
  });
}

function addArchitectureFlow(pptx, slide, items) {
  const startX = 0.5;
  const y = 2.94;
  const boxWidth = 2.28;
  items.forEach((item, index) => {
    const x = startX + index * 2.55;
    slide.addShape(pptx.ShapeType.roundRect, { x, y, w:boxWidth, h:0.3, rectRadius:0.04, fill:{color:index % 2 ? 'EAF3FA' : 'E9F6F3'}, line:{color:index % 2 ? '8EBADB' : '73BAAE', width:0.7} });
    addText(slide, item, { x:x + 0.08, y:y + 0.09, w:boxWidth - 0.16, h:0.1, fontSize:7.2, bold:true, color:'17324A', align:'center' });
    if (index < items.length - 1) slide.addShape(pptx.ShapeType.chevron, { x:x + boxWidth + 0.05, y:y + 0.09, w:0.17, h:0.12, fill:{color:'36A9B1'}, line:{color:'36A9B1'} });
  });
}

function addOfferProfileSlide(pptx, offering, partner, index) {
  const profile = offerProfile(offering, partner);
  const slide = pptx.addSlide();
  slide.background = { color:'FFFFFF' };
  slide.addShape(pptx.ShapeType.rect, { x:0, y:0, w:13.333, h:0.62, fill:{color:'182B44'}, line:{color:'182B44'} });
  addText(slide, 'S E C T I O N  5   |   G R O W T H  L E V E R S  ·  T E C H N I C A L  P L A N', { x:0.5, y:0.24, w:7.9, h:0.12, fontSize:8.5, color:'43C7F4', charSpacing:1.2 });
  addText(slide, 'S C A L A B L E   E X E C U T I O N', { x:10.55, y:0.24, w:2.45, h:0.12, fontSize:8.2, color:'D7F000', align:'right', charSpacing:1.1 });
  addText(slide, `Offer ${String(index + 1).padStart(2, '0')}   //   ${profile.name}`, { x:0.47, y:0.9, w:12.35, h:0.38, fontFace:'Aptos Display', fontSize:22.5, color:'292929' });
  slide.addShape(pptx.ShapeType.rect, { x:0, y:1.54, w:13.333, h:0.57, fill:{color:'DCEEF9'}, line:{color:'DCEEF9'} });
  addText(slide, offering.conversation || 'Frontier Transformation', { x:0.5, y:1.72, w:3.05, h:0.14, fontSize:9, bold:true, color:'C43A16' });
  addText(slide, '·    Frontier    ·', { x:3.15, y:1.72, w:1.35, h:0.14, fontSize:8.5, color:'E85D04', align:'center' });
  addText(slide, `Solution Area: ${offering.solutionArea || 'Cross-Solutions'}`, { x:4.5, y:1.72, w:2.9, h:0.14, fontSize:8.4, color:'182B44' });
  addText(slide, `Led by: ${partner} ${profile.practice}   ·   PSA: ${profile.owner}   ·   Segment: ${offering.customerSegment || 'SME&C'}   ·   Build SU: ${offering.buildSu || 'Local'}   ·   Activation SUs: ${offering.activationSus || 'Local'}`, { x:0.5, y:1.91, w:12.3, h:0.1, fontSize:6.8, color:'263746' });
  addText(slide, 'CONCEPT', { x:0.5, y:2.27, w:1.2, h:0.13, fontSize:9.4, color:'182B44' });
  addText(slide, profile.concept, { x:0.5, y:2.5, w:12.35, h:0.37, fontSize:9.2, color:'282828', breakLine:true, valign:'top' });
  addArchitectureFlow(pptx, slide, profile.architecture);
  addProfileTable(pptx, slide, { x:0.5, y:3.64, w:6.05, title:'MICROSOFT LICENSE STACK', columns:['License','Role'], rows:profile.licenses });
  addProfileTable(pptx, slide, { x:6.9, y:3.64, w:6.03, title:'PARTNER SERVICES', columns:['Service','Owner (partner entity)'], rows:profile.services });
  addText(slide, 'REVENUE MODEL', { x:0.5, y:5.57, w:2.2, h:0.15, fontSize:9.5, color:'182B44' });
  profile.revenue.slice(0, 4).forEach((text, row) => addText(slide, `·  ${text}`, { x:0.5, y:5.82 + row * 0.19, w:3.7, h:0.14, fontSize:8.1, color:'333333' }));
  addText(slide, 'PSA INVOLVED', { x:4.55, y:5.57, w:2.2, h:0.15, fontSize:9.5, color:'182B44' });
  addText(slide, `Lead: ${profile.owner}\nSupport: ${profile.practice}`, { x:4.55, y:5.82, w:3.05, h:0.42, fontSize:8.1, color:'333333', breakLine:true, valign:'top' });
  addText(slide, 'MILESTONES FY27', { x:8.0, y:5.57, w:2.2, h:0.15, fontSize:9.5, color:'182B44' });
  profile.milestones.slice(0, 4).forEach((text, row) => addText(slide, text, { x:8.0, y:5.82 + row * 0.19, w:4.85, h:0.14, fontSize:7.9, color:'333333' }));
  addText(slide, 'FY27 Partner Business Plan  ·  Microsoft Confidential', { x:0.5, y:7.18, w:4.7, h:0.12, fontSize:7.5, color:'888888' });
  addText(slide, 'Owner: GxPSA', { x:11.7, y:7.18, w:1.15, h:0.12, fontSize:7.5, color:'888888', align:'right' });
}

async function generateTransformationBoardPpt({ partner, priorities = [], offerings = [] }) {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Partner Frontier Transformation';
  pptx.company = 'Microsoft';
  pptx.subject = 'Frontier Transformation + Conversation Topics';
  pptx.title = `${partner} Frontier Transformation Services`;
  pptx.lang = 'en-US';
  pptx.theme = { headFontFace:'Aptos Display', bodyFontFace:'Aptos', lang:'en-US' };

  const slide = pptx.addSlide();
  slide.background = { color:COLORS.white };
  const left = 0.12;
  const groupWidth = 0.24;
  const topicWidth = 1.78;
  const stageWidth = 2.22;
  const stageStart = left + groupWidth + topicWidth;
  const selected = new Set(priorities.map((item) => item.conversationPriority));
  const placements = offerings.map((offering, index) => ({ offering, board:safeBoard(offering, index) }));
  const priorityTopics = TOPICS.filter(([, , , conversation]) => selected.has(conversation));
  const visibleTopics = priorityTopics.length ? priorityTopics : TOPICS.slice(0, 4);

  addText(slide, `${partner} Frontier Transformation Services for SMB and Commercial Customers`, {
    x:0.58, y:0.05, w:12.15, h:0.32, fontFace:'Aptos Display', fontSize:18.5, color:'111111'
  });
  addText(slide, 'Frontier Transformation + Conversation Topics', {
    x:0.58, y:0.38, w:8.6, h:0.3, fontFace:'Aptos Display', fontSize:17, color:'111111'
  });

  slide.addImage({ data:headerGradient(), x:left, y:0.78, w:13.08, h:0.58 });
  addText(slide, 'MCEM Stage', { x:left, y:0.96, w:groupWidth + topicWidth, h:0.2, fontSize:11, bold:true, color:COLORS.white, align:'center' });
  STAGES.forEach(([, label], index) => {
    const x = stageStart + index * stageWidth;
    slide.addShape(pptx.ShapeType.roundRect, { x:x + 0.1, y:0.88, w:stageWidth - 0.2, h:0.38, rectRadius:0.08, fill:{color:'EFF7FC'}, line:{color:'D8EAF4', width:0.7} });
    addText(slide, label, { x:x + 0.16, y:0.98, w:stageWidth - 0.32, h:0.14, fontSize:9.5, bold:true, color:'172B3F', align:'center' });
  });

  slide.addShape(pptx.ShapeType.roundRect, { x:left + groupWidth + 0.03, y:1.42, w:topicWidth - 0.08, h:0.36, rectRadius:0.05, fill:{color:COLORS.white}, line:{color:'8298A5', width:1} });
  addText(slide, 'Conversation Topic', { x:left + groupWidth + 0.08, y:1.52, w:topicWidth - 0.18, h:0.13, fontSize:9.5, color:'263746', align:'center' });
  STAGES.forEach(([, , note], index) => {
    const x = stageStart + index * stageWidth;
    addText(slide, note, { x:x + 0.08, y:1.43, w:stageWidth - 0.16, h:0.34, fontSize:8.1, bold:true, color:'3B83BC', align:'center', valign:'mid' });
  });

  slide.addShape(pptx.ShapeType.roundRect, { x:stageStart + 0.05, y:1.82, w:stageWidth * 5 - 0.1, h:0.32, rectRadius:0.04, fill:{color:'D3E9DF'}, line:{color:'D3E9DF'} });
  addText(slide, `${partner} Frontier Engineering Services (Blueprint, Implementation, Management) Start Service!`, {
    x:stageStart + 0.15, y:1.9, w:stageWidth * 5 - 0.3, h:0.14, fontSize:8.4, bold:true, italic:true, color:'243B36', align:'center'
  });

  const rowTop = 2.2;
  const boardHeight = 4.28;
  const rowHeight = boardHeight / visibleTopics.length;
  const cardGap = 0.035;
  const cellCounts = visibleTopics.flatMap(([topic]) => STAGES.map(([stage]) =>
    placements.filter((item) => item.board.topic === topic && item.board.stage === stage).length
  ));
  const maxCellOfferings = Math.max(1, ...cellCounts);
  const cardColumns = Math.min(4, Math.max(1, Math.ceil(maxCellOfferings / 4)));
  const cardRows = Math.ceil(maxCellOfferings / cardColumns);
  const uniformCardHeight = (rowHeight - 0.08 - cardGap * Math.max(0, cardRows - 1)) / cardRows;
  const frontierCount = visibleTopics.filter(([, , type]) => type === 'Frontier').length;
  const coreCount = visibleTopics.length - frontierCount;
  if (frontierCount) {
    const frontierHeight = rowHeight * frontierCount;
    slide.addShape(pptx.ShapeType.roundRect, { x:left, y:rowTop, w:groupWidth - 0.04, h:frontierHeight - 0.03, rectRadius:0.03, fill:{color:'4B9897'}, line:{color:'4B9897'} });
    addText(slide, 'Frontier', { x:left - 0.73, y:rowTop + (frontierHeight - 0.16) / 2, w:1.65, h:0.16, fontSize:8.2, bold:true, color:COLORS.white, rotate:270, align:'center' });
  }
  if (coreCount) {
    const coreTop = rowTop + rowHeight * frontierCount;
    const coreHeight = rowHeight * coreCount;
    slide.addShape(pptx.ShapeType.roundRect, { x:left, y:coreTop, w:groupWidth - 0.04, h:coreHeight - 0.03, rectRadius:0.03, fill:{color:'294773'}, line:{color:'294773'} });
    addText(slide, 'Core', { x:left - 0.73, y:coreTop + (coreHeight - 0.16) / 2, w:1.65, h:0.16, fontSize:8.2, bold:true, color:COLORS.white, rotate:270, align:'center' });
  }

  visibleTopics.forEach(([topic, label, type], rowIndex) => {
    const y = rowTop + rowIndex * rowHeight;
    const topicFill = type === 'Frontier' ? COLORS.green : COLORS.paleBlue;
    slide.addShape(pptx.ShapeType.roundRect, { x:left + groupWidth, y:y + 0.02, w:topicWidth - 0.05, h:rowHeight - 0.04, rectRadius:0.03, fill:{color:topicFill}, line:{color:COLORS.line, width:0.7} });
    addText(slide, label, { x:left + groupWidth + 0.08, y:y + 0.13, w:topicWidth - 0.21, h:rowHeight - 0.26, fontSize:10.2, bold:true, italic:true, color:type === 'Frontier' ? COLORS.greenInk : COLORS.blueInk, align:'center', valign:'mid' });

    STAGES.forEach(([stage], stageIndex) => {
      const x = stageStart + stageIndex * stageWidth;
      slide.addShape(pptx.ShapeType.rect, { x, y, w:stageWidth, h:rowHeight, fill:{color:COLORS.paper}, line:{color:COLORS.line, width:0.45} });
      const cellOfferings = placements.filter((item) => item.board.topic === topic && item.board.stage === stage)
        .sort((a, b) => a.board.order - b.board.order);
      const cellColumns = Math.min(cardColumns, Math.max(1, cellOfferings.length));
      const cardWidth = (stageWidth - 0.12 - cardGap * Math.max(0, cellColumns - 1)) / cellColumns;
      cellOfferings.forEach((item, cardIndex) => {
        const cardColumn = cardIndex % cellColumns;
        const cardRow = Math.floor(cardIndex / cellColumns);
        const cardX = x + 0.06 + cardColumn * (cardWidth + cardGap);
        const cardY = y + 0.04 + cardRow * (uniformCardHeight + cardGap);
        if (cardY + uniformCardHeight > y + rowHeight - 0.02) return;
        const fill = type === 'Frontier' ? COLORS.green : COLORS.paleBlue;
        const offeringName = item.offering.offeringName || item.offering.roadmapOfferingName || 'Unnamed Offering';
        const pmxUrl = item.offering.progress?.pmxUrl;
        slide.addShape(pptx.ShapeType.roundRect, { x:cardX, y:cardY, w:cardWidth, h:uniformCardHeight, rectRadius:0.025, fill:{color:fill}, line:{color:'A8C4CD', width:0.55} });
        addText(slide, offeringName, {
          x:cardX + 0.05, y:cardY + 0.025, w:cardWidth - 0.1, h:uniformCardHeight - 0.05, fontSize:Math.max(5.5, Math.min(8.5, uniformCardHeight * 18)), bold:true, italic:true, color:type === 'Frontier' ? COLORS.greenInk : COLORS.blueInk, align:'center', valign:'mid'
        });
        if (pmxUrl) slide.addShape(pptx.ShapeType.rect, { x:cardX, y:cardY, w:cardWidth, h:uniformCardHeight, fill:{color:'FFFFFF', transparency:100}, line:{color:'FFFFFF', transparency:100}, hyperlink:{url:pmxUrl, tooltip:'Open PMX'} });
      });
    });
  });

  const footerTop = rowTop + rowHeight * visibleTopics.length + 0.05;
  addText(slide, 'Exit Criteria', { x:left + groupWidth, y:footerTop + 0.08, w:topicWidth - 0.1, h:0.16, fontSize:8.2, bold:true, color:'222222', align:'right' });
  EXIT_CRITERIA.forEach((text, index) => {
    const x = stageStart + index * stageWidth;
    slide.addShape(pptx.ShapeType.rect, { x, y:footerTop, w:stageWidth, h:0.49, fill:{color:COLORS.white}, line:{color:'E0E5E8', width:0.5} });
    addText(slide, text, { x:x + 0.08, y:footerTop + 0.07, w:stageWidth - 0.16, h:0.34, fontSize:5.9, bold:true, color:'333333', valign:'top' });
  });
  addText(slide, 'How to use:', { x:left, y:7.19, w:0.72, h:0.14, fontSize:7.1, bold:true, color:'49B8B3' });
  addText(slide, 'Only the four selected Partner priorities are shown  ·  Frontier = Green  ·  Core = Blue  ·  Each cell maps an Offering to its conversation topic and MCEM stage', {
    x:left + 0.75, y:7.19, w:11.9, h:0.14, fontSize:6.8, color:'444444'
  });

  offerings.forEach((offering, index) => addOfferProfileSlide(pptx, offering, partner, index));

  return pptx.write({ outputType:'nodebuffer' });
}

module.exports = { generateTransformationBoardPpt };