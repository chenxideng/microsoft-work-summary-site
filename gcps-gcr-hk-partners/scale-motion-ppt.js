const pptxgen = require('pptxgenjs');

const COLORS = {
  ink:'101A35', blue:'0867C7', purple:'7448C8', teal:'1597A6', cyan:'21C3C8',
  pale:'F4F7FB', paleBlue:'EAF3FF', line:'CAD5E2', white:'FFFFFF', black:'111111',
  green:'12805C', gold:'C78A10', red:'C43A3A', muted:'536273'
};

function text(slide, value, options) {
  slide.addText(String(value || ''), {
    fontFace:'Aptos', margin:0.04, breakLine:false, fit:'shrink', color:COLORS.ink,
    valign:'mid', ...options
  });
}

function box(slide, pptx, options) {
  slide.addShape(options.shape || pptx.ShapeType.roundRect, {
    rectRadius:0.04, fill:{ color:options.fill || COLORS.white },
    line:{ color:options.line || COLORS.line, width:options.lineWidth || 0.7 },
    x:options.x, y:options.y, w:options.w, h:options.h
  });
}

function bulletLines(value) {
  return String(value || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean).map(item => `•  ${item}`).join('\n');
}

function compact(value, maxLength = 120) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1).trim()}…` : normalized;
}

function distiTemplatePlan(plan) {
  const stages = Array.isArray(plan.ecosystemStages) ? plan.ecosystemStages : [];
  const segments = Array.isArray(plan.resellerSegments) ? plan.resellerSegments : [];
  const engines = Array.isArray(plan.growthEngines) ? plan.growthEngines : [];
  const kpis = Array.isArray(plan.distiKpis) ? plan.distiKpis : [];
  const equation = Array.isArray(plan.growthEquation) ? plan.growthEquation : [];
  return {
    partner:plan.partner,
    tga:stages.slice(0, 5).map(item => ({ title:item.stage, action:compact(item.exitCriteria, 55) })),
    output:'Active 2T reseller ecosystem\nRepeatable Frontier cloud growth',
    plays:segments.slice(0, 4).map((item, index) => ({
      title:item.segment,
      activities:[compact(item.profile, 75), compact(item.motion, 90)].join('\n'),
      products:index === 0 ? 'REACH' : index === 1 ? 'FREQUENCY' : index === 2 ? 'YIELD' : 'NEW GROWTH',
      businessValue:compact(item.success, 70)
    })),
    bands:engines.slice(0, 3).map((item, index) => ({
      title:index === 0 ? 'PORTFOLIO INTELLIGENCE' : index === 1 ? 'FRONTIER CAPABILITY' : 'PIPELINE & GOVERNANCE',
      action:compact(item.mandate, 100),
      businessValue:compact(item.outputs, 80)
    })),
    lifecycle:stages.slice(0, 5).map(item => ({ stage:item.stage, action:compact(item.action, 62), exitCriteria:compact(item.exitCriteria, 48) })),
    kpis:kpis.slice(0, 5),
    lifecycleSummary:stages.slice(0, 6).map(item => item.stage).join('  →  '),
    outcomeSummary:equation.map(item => `${item.metric}: ${item.target}`).join('  •  ')
  };
}

function addMotionSlide(pptx, plan) {
  const slide = pptx.addSlide();
  slide.background = { color:COLORS.black };
  text(slide, 'FY27 Solution Plays and Motion – Hong Kong', { x:0.45, y:0.08, w:11.7, h:0.42, fontFace:'Aptos Display', fontSize:24, bold:true, color:'050505', align:'center' });
  box(slide, pptx, { x:12.1, y:0, w:1.23, h:0.7, fill:'F4372D', line:'F4372D', shape:pptx.ShapeType.rect });
  text(slide, '✿', { x:12.22, y:0.07, w:0.98, h:0.52, fontFace:'Arial Unicode MS', fontSize:28, bold:true, color:COLORS.white, align:'center' });

  const left = 0.08;
  const top = 0.78;
  const leftWidth = 3.48;
  const rightX = 3.7;
  const rightWidth = 9.55;
  box(slide, pptx, { x:left, y:top, w:leftWidth, h:5.42, fill:COLORS.pale, line:COLORS.line });
  text(slide, 'TGA (within UMM) MOTION', { x:left + 0.26, y:top + 0.2, w:leftWidth - 0.52, h:0.26, fontSize:15, bold:true, color:COLORS.ink });
  slide.addShape(pptx.ShapeType.line, { x:left + 0.25, y:top + 0.65, w:leftWidth - 0.5, h:0, line:{color:COLORS.line,width:1} });
  const tga = Array.isArray(plan.tga) ? plan.tga.slice(0, 5) : [];
  tga.forEach((item, index) => {
    const y = top + 0.82 + index * 0.78;
    slide.addShape(pptx.ShapeType.ellipse, { x:left + 0.26, y:y + 0.04, w:0.36, h:0.36, fill:{color:COLORS.white}, line:{color:index === 1 ? COLORS.purple : COLORS.blue,width:1.4} });
    if(index < 4) slide.addShape(pptx.ShapeType.line, { x:left + 0.44, y:y + 0.4, w:0, h:0.42, line:{color:COLORS.blue,width:1.2} });
    text(slide, String(index + 1), { x:left + 0.34, y:y + 0.13, w:0.2, h:0.12, fontSize:8, bold:true, color:index === 1 ? COLORS.purple : COLORS.blue, align:'center' });
    text(slide, item.title, { x:left + 0.74, y:y + 0.02, w:index === 1 ? 1.22 : 2.34, h:0.4, fontSize:11.5, bold:index === 1, color:index === 1 ? COLORS.purple : COLORS.ink, valign:'mid' });
    if(index === 1) {
      slide.addShape(pptx.ShapeType.chevron, { x:left + 2.15, y:y + 0.02, w:1.14, h:0.4, fill:{color:COLORS.purple}, line:{color:COLORS.purple} });
      text(slide, 'Unique Value', { x:left + 2.19, y:y + 0.14, w:0.94, h:0.13, fontSize:6.6, bold:true, color:COLORS.white, align:'center' });
    }
  });
  box(slide, pptx, { x:left + 0.18, y:5.42, w:leftWidth - 0.36, h:0.58, fill:COLORS.white, line:COLORS.blue });
  text(slide, 'OUTPUT', { x:left + 0.4, y:5.52, w:0.7, h:0.16, fontSize:10, bold:true, color:COLORS.blue });
  text(slide, bulletLines(plan.output), { x:left + 1.1, y:5.48, w:2.0, h:0.36, fontSize:7.7, color:COLORS.ink, valign:'top' });

  box(slide, pptx, { x:rightX, y:top, w:rightWidth, h:3.58, fill:COLORS.white, line:COLORS.line });
  text(slide, 'SCALE MOTION', { x:rightX + 0.2, y:top + 0.15, w:rightWidth - 0.4, h:0.28, fontSize:20, bold:true, color:COLORS.ink, align:'center' });
  const plays = Array.isArray(plan.plays) ? plan.plays.slice(0, 4) : [];
  const playWidth = rightWidth / 4;
  plays.forEach((item, index) => {
    const x = rightX + index * playWidth;
    const accent = [COLORS.blue, COLORS.purple, COLORS.teal, COLORS.cyan][index];
    slide.addShape(pptx.ShapeType.rect, { x:x + 0.08, y:top + 0.58, w:playWidth - 0.16, h:0.05, fill:{color:accent}, line:{color:accent} });
    if(index) slide.addShape(pptx.ShapeType.line, { x, y:top + 0.63, w:0, h:2.86, line:{color:COLORS.line,width:0.7} });
    text(slide, item.title, { x:x + 0.12, y:top + 0.72, w:playWidth - 0.24, h:0.38, fontSize:9.2, bold:true, color:accent, align:'center' });
    text(slide, bulletLines(item.activities), { x:x + 0.2, y:top + 1.13, w:playWidth - 0.4, h:0.82, fontSize:7.4, color:COLORS.ink, valign:'top' });
    slide.addShape(pptx.ShapeType.hexagon, { x:x + playWidth / 2 - 0.28, y:top + 2.08, w:0.56, h:0.56, rotate:index * 12, fill:{color:accent,transparency:4}, line:{color:accent,width:1.2} });
    text(slide, item.products, { x:x + 0.22, y:top + 2.76, w:playWidth - 0.44, h:0.34, fontSize:8.8, color:COLORS.ink, align:'center' });
  });

  const bands = Array.isArray(plan.bands) ? plan.bands.slice(0, 3) : [];
  bands.forEach((item, index) => {
    const y = 4.46 + index * 0.55;
    box(slide, pptx, { x:rightX, y, w:rightWidth, h:0.47, fill:index === 2 ? 'EDF4FF' : COLORS.white, line:COLORS.line });
    text(slide, ['◇','♜','⌁'][index], { x:rightX + 0.28, y:y + 0.07, w:0.42, h:0.26, fontSize:16, bold:true, color:index === 1 ? COLORS.purple : COLORS.blue, align:'center' });
    text(slide, item.title, { x:rightX + 0.82, y:y + 0.11, w:2.35, h:0.18, fontSize:11.2, bold:true, color:index === 1 ? COLORS.purple : COLORS.ink });
    slide.addShape(pptx.ShapeType.line, { x:rightX + 3.25, y:y + 0.08, w:0, h:0.29, line:{color:COLORS.ink,width:1.1} });
    text(slide, `${item.action}${item.businessValue ? `  |  ${item.businessValue}` : ''}`, { x:rightX + 3.55, y:y + 0.07, w:5.7, h:0.25, fontSize:8.6, color:COLORS.ink });
  });

  box(slide, pptx, { x:0.08, y:6.38, w:13.17, h:0.58, fill:COLORS.blue, line:COLORS.blue });
  slide.addShape(pptx.ShapeType.ellipse, { x:0.3, y:6.46, w:0.38, h:0.38, fill:{color:COLORS.blue}, line:{color:COLORS.white,width:1.5} });
  slide.addShape(pptx.ShapeType.line, { x:0.49, y:6.43, w:0.22, h:0.22, line:{color:COLORS.white,width:1.3,beginArrowType:'none',endArrowType:'triangle'} });
  const lifecycleSummary = plan.lifecycleSummary || (plan.lifecycle || []).slice(0, 5).map(item => item.stage).join('  →  ');
  text(slide, lifecycleSummary, { x:0.95, y:6.48, w:5.95, h:0.18, fontSize:7.8, bold:true, color:COLORS.white, align:'center' });
  slide.addShape(pptx.ShapeType.line, { x:7.02, y:6.44, w:0, h:0.4, line:{color:COLORS.white,width:1.2} });
  text(slide, plan.outcomeSummary || 'Use Case Discovery  •  PoC  •  Adoption  •  24x7 Managed services', { x:7.25, y:6.5, w:5.65, h:0.2, fontSize:9.7, bold:true, color:COLORS.white, align:'center' });
  box(slide, pptx, { x:0.12, y:7.05, w:13.09, h:0.32, fill:COLORS.pale, line:COLORS.line });
  text(slide, '▥', { x:0.28, y:7.08, w:0.42, h:0.2, fontSize:14, bold:true, color:COLORS.blue, align:'center' });
  text(slide, 'KPI', { x:0.92, y:7.12, w:0.7, h:0.15, fontSize:11, bold:true, color:COLORS.ink });
  text(slide, (plan.kpis || []).slice(0, 5).map(item => `${item.name}: ${item.target}`).join('   •   '), { x:1.45, y:7.1, w:11.3, h:0.17, fontSize:8.5, color:COLORS.ink, align:'center' });
  return slide;
}

function addFlywheelSlide(pptx, plan) {
  const slide = pptx.addSlide();
  slide.background = { color:'F7FAFD' };
  text(slide, `${plan.partner} Commercial Value & Compound Growth Flywheel`, { x:0.55, y:0.28, w:12.25, h:0.42, fontFace:'Aptos Display', fontSize:24, bold:true, color:COLORS.ink });
  text(slide, plan.flywheelNarrative, { x:0.58, y:0.82, w:12.0, h:0.42, fontSize:10.5, color:COLORS.muted, valign:'top' });
  const flywheel = Array.isArray(plan.flywheel) ? plan.flywheel.slice(0, 5) : [];
  flywheel.forEach((item, index) => {
    const angle = (-90 + index * 72) * Math.PI / 180;
    const x = 6.66 + Math.cos(angle) * 3.2 - 1.15;
    const y = 4.04 + Math.sin(angle) * 2.05 - 0.68;
    const accent = [COLORS.blue, COLORS.purple, COLORS.teal, COLORS.green, COLORS.gold][index];
    box(slide, pptx, { x, y, w:2.3, h:1.36, fill:COLORS.white, line:accent, lineWidth:1.5 });
    text(slide, `${index + 1}. ${item.stage}`, { x:x + 0.14, y:y + 0.12, w:2.02, h:0.2, fontSize:10.2, bold:true, color:accent, align:'center' });
    text(slide, item.action, { x:x + 0.16, y:y + 0.4, w:1.98, h:0.34, fontSize:7.4, color:COLORS.ink, align:'center' });
    text(slide, item.businessValue, { x:x + 0.16, y:y + 0.77, w:1.98, h:0.38, fontSize:7.1, bold:true, color:COLORS.green, align:'center' });
    if(index < flywheel.length - 1) {
      const nextAngle = (-90 + (index + 1) * 72) * Math.PI / 180;
      slide.addShape(pptx.ShapeType.chevron, { x:6.51 + Math.cos((angle + nextAngle) / 2) * 2.5, y:3.92 + Math.sin((angle + nextAngle) / 2) * 1.6, w:0.32, h:0.25, rotate:index * 72 + 20, fill:{color:accent}, line:{color:accent} });
    }
  });
  slide.addShape(pptx.ShapeType.ellipse, { x:5.28, y:3.12, w:2.76, h:1.72, fill:{color:'102B4E'}, line:{color:COLORS.cyan,width:2} });
  text(slide, 'COMPOUND\nGROWTH', { x:5.55, y:3.5, w:2.22, h:0.44, fontSize:17, bold:true, color:COLORS.white, align:'center' });
  text(slide, plan.compoundingModel, { x:3.68, y:6.43, w:5.98, h:0.5, fontSize:10, bold:true, color:COLORS.ink, align:'center', valign:'top' });
  return slide;
}

function addDistiHeader(slide, pptx, plan, section, title, subtitle) {
  slide.background = { color:'F7FAFD' };
  box(slide, pptx, { x:0, y:0, w:13.33, h:0.18, fill:COLORS.blue, line:COLORS.blue, shape:pptx.ShapeType.rect });
  text(slide, section, { x:0.55, y:0.35, w:2.4, h:0.2, fontSize:8.5, bold:true, color:COLORS.blue, charSpacing:1.5 });
  text(slide, title, { x:0.55, y:0.58, w:12.2, h:0.42, fontFace:'Aptos Display', fontSize:22, bold:true, color:COLORS.ink });
  text(slide, subtitle, { x:0.57, y:1.04, w:11.9, h:0.32, fontSize:9.5, color:COLORS.muted, valign:'top' });
  text(slide, plan.partner, { x:10.65, y:0.35, w:2.1, h:0.2, fontSize:8.5, bold:true, color:COLORS.muted, align:'right' });
}

function addDistiExecutiveSlide(pptx, plan) {
  const slide = pptx.addSlide();
  addDistiHeader(slide, pptx, plan, 'FRONTIER DISTRIBUTOR MOTION · 01', 'Scale the market through a productive reseller ecosystem', plan.ecosystemNorthStar);
  const equation = Array.isArray(plan.growthEquation) ? plan.growthEquation.slice(0, 3) : [];
  equation.forEach((item, index) => {
    const x = 0.55 + index * 4.22;
    const accent = [COLORS.blue, COLORS.purple, COLORS.green][index];
    box(slide, pptx, { x, y:1.57, w:3.75, h:1.68, fill:COLORS.white, line:accent, lineWidth:1.5 });
    text(slide, item.metric, { x:x + 0.18, y:1.73, w:1.4, h:0.26, fontSize:16, bold:true, color:accent });
    text(slide, item.target, { x:x + 1.65, y:1.75, w:1.88, h:0.22, fontSize:10, bold:true, color:accent, align:'right' });
    text(slide, item.definition, { x:x + 0.18, y:2.06, w:3.35, h:0.3, fontSize:8.5, bold:true, color:COLORS.ink });
    text(slide, item.lever, { x:x + 0.18, y:2.42, w:3.35, h:0.58, fontSize:7.7, color:COLORS.muted, valign:'top' });
    if(index < 2) text(slide, '×', { x:x + 3.78, y:2.18, w:0.43, h:0.28, fontSize:18, bold:true, color:COLORS.blue, align:'center' });
  });
  text(slide, 'RESELLER PORTFOLIO ARCHITECTURE', { x:0.58, y:3.58, w:4.0, h:0.24, fontSize:10, bold:true, color:COLORS.ink });
  const segments = Array.isArray(plan.resellerSegments) ? plan.resellerSegments.slice(0, 4) : [];
  segments.forEach((item, index) => {
    const x = 0.55 + index * 3.16;
    const accent = [COLORS.blue, COLORS.purple, COLORS.teal, COLORS.gold][index];
    box(slide, pptx, { x, y:3.93, w:2.86, h:2.33, fill:COLORS.white, line:COLORS.line });
    slide.addShape(pptx.ShapeType.rect, { x, y:3.93, w:0.06, h:2.33, fill:{color:accent}, line:{color:accent} });
    text(slide, item.segment, { x:x + 0.18, y:4.08, w:2.5, h:0.28, fontSize:11, bold:true, color:accent });
    text(slide, item.profile, { x:x + 0.18, y:4.45, w:2.5, h:0.44, fontSize:7.4, color:COLORS.ink, valign:'top' });
    text(slide, item.motion, { x:x + 0.18, y:4.98, w:2.5, h:0.5, fontSize:7.3, color:COLORS.muted, valign:'top' });
    box(slide, pptx, { x:x + 0.15, y:5.61, w:2.56, h:0.45, fill:'EFF9F5', line:'BBDDD1' });
    text(slide, item.success, { x:x + 0.25, y:5.68, w:2.36, h:0.28, fontSize:6.8, bold:true, color:COLORS.green, align:'center' });
  });
  box(slide, pptx, { x:0.55, y:6.54, w:12.22, h:0.55, fill:'102B4E', line:'102B4E' });
  text(slide, plan.compoundingModel, { x:0.82, y:6.68, w:11.68, h:0.22, fontSize:9.5, bold:true, color:COLORS.white, align:'center' });
}

function addDistiFunnelSlide(pptx, plan) {
  const slide = pptx.addSlide();
  addDistiHeader(slide, pptx, plan, 'FRONTIER DISTRIBUTOR MOTION · 02', 'Recruitment-to-scale operating funnel', 'A stage is complete only when its exit criterion is evidenced and it advances reseller productivity or customer economics.');
  const stages = Array.isArray(plan.ecosystemStages) ? plan.ecosystemStages.slice(0, 6) : [];
  stages.forEach((item, index) => {
    const x = 0.28 + index * 2.14;
    const accent = [COLORS.blue, '315DBA', COLORS.purple, COLORS.teal, COLORS.green, COLORS.gold][index];
    box(slide, pptx, { x, y:1.55, w:1.92, h:3.38, fill:COLORS.white, line:accent, lineWidth:1.1 });
    text(slide, `0${index + 1}`, { x:x + 0.14, y:1.7, w:0.34, h:0.2, fontSize:10, bold:true, color:accent });
    text(slide, item.stage, { x:x + 0.52, y:1.67, w:1.2, h:0.28, fontSize:9.3, bold:true, color:accent });
    text(slide, item.action, { x:x + 0.14, y:2.08, w:1.64, h:0.92, fontSize:6.9, color:COLORS.ink, valign:'top' });
    text(slide, 'EXIT CRITERIA', { x:x + 0.14, y:3.1, w:1.64, h:0.16, fontSize:6.2, bold:true, color:COLORS.muted });
    text(slide, item.exitCriteria, { x:x + 0.14, y:3.31, w:1.64, h:0.55, fontSize:6.6, color:COLORS.muted, valign:'top' });
    box(slide, pptx, { x:x + 0.1, y:4.08, w:1.72, h:0.66, fill:'EFF9F5', line:'BBDDD1' });
    text(slide, item.businessValue, { x:x + 0.2, y:4.17, w:1.52, h:0.45, fontSize:6.2, bold:true, color:COLORS.green, align:'center' });
  });
  text(slide, 'ECOSYSTEM SCORECARD', { x:0.55, y:5.23, w:2.5, h:0.22, fontSize:10, bold:true, color:COLORS.ink });
  const kpis = Array.isArray(plan.distiKpis) ? plan.distiKpis.slice(0, 9) : [];
  kpis.forEach((item, index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const x = 0.55 + column * 4.12;
    const y = 5.58 + row * 0.46;
    box(slide, pptx, { x, y, w:3.75, h:0.36, fill:index % 2 ? COLORS.white : 'F0F5F9', line:COLORS.line });
    text(slide, item.name, { x:x + 0.12, y:y + 0.08, w:2.35, h:0.15, fontSize:7.1, bold:true, color:COLORS.ink });
    text(slide, item.target, { x:x + 2.48, y:y + 0.08, w:1.12, h:0.15, fontSize:7.1, bold:true, color:COLORS.green, align:'right' });
  });
}

function addDistiOperatingSystemSlide(pptx, plan) {
  const slide = pptx.addSlide();
  addDistiHeader(slide, pptx, plan, 'FRONTIER DISTRIBUTOR MOTION · 03', 'Growth engines, capability gates, and governance', 'The distributor operates one connected system from portfolio intelligence and readiness to offer, pipeline, support, and reinvestment.');
  const engines = Array.isArray(plan.growthEngines) ? plan.growthEngines.slice(0, 6) : [];
  engines.forEach((item, index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const x = 0.45 + column * 4.25;
    const y = 1.48 + row * 1.57;
    const accent = [COLORS.blue, COLORS.purple, COLORS.teal, COLORS.green, COLORS.gold, '315DBA'][index];
    box(slide, pptx, { x, y, w:3.92, h:1.38, fill:COLORS.white, line:accent });
    text(slide, `0${index + 1}  ${item.title}`, { x:x + 0.14, y:y + 0.1, w:3.64, h:0.25, fontSize:9.2, bold:true, color:accent });
    text(slide, item.mandate, { x:x + 0.14, y:y + 0.38, w:3.64, h:0.28, fontSize:6.9, color:COLORS.ink, valign:'top' });
    text(slide, bulletLines(item.plays), { x:x + 0.14, y:y + 0.7, w:2.2, h:0.5, fontSize:6.2, color:COLORS.muted, valign:'top' });
    text(slide, item.businessValue, { x:x + 2.4, y:y + 0.7, w:1.36, h:0.48, fontSize:6.2, bold:true, color:COLORS.green, align:'right', valign:'top' });
  });
  text(slide, 'CAPABILITY GATES', { x:0.48, y:4.82, w:2.2, h:0.2, fontSize:9.5, bold:true, color:COLORS.ink });
  const gates = Array.isArray(plan.capabilityGates) ? plan.capabilityGates.slice(0, 6) : [];
  gates.forEach((item, index) => {
    const x = 0.45 + index * 2.12;
    box(slide, pptx, { x, y:5.12, w:1.94, h:0.86, fill:index % 2 ? 'EDF4FF' : COLORS.white, line:COLORS.line });
    text(slide, item.capability, { x:x + 0.12, y:5.23, w:1.7, h:0.2, fontSize:7.7, bold:true, color:COLORS.blue, align:'center' });
    text(slide, item.resellerScaleProof, { x:x + 0.12, y:5.48, w:1.7, h:0.33, fontSize:5.8, color:COLORS.muted, align:'center', valign:'top' });
  });
  const cadences = Array.isArray(plan.cadences) ? plan.cadences.slice(0, 4) : [];
  cadences.forEach((item, index) => {
    const x = 0.45 + index * 3.16;
    box(slide, pptx, { x, y:6.25, w:2.92, h:0.62, fill:'102B4E', line:'102B4E' });
    text(slide, item.rhythm, { x:x + 0.12, y:6.34, w:1.08, h:0.18, fontSize:7, bold:true, color:COLORS.white });
    text(slide, item.decision, { x:x + 1.18, y:6.32, w:1.6, h:0.3, fontSize:5.6, color:'DCEEFF', valign:'top' });
  });
}

function addDistiFlywheelSlide(pptx, plan) {
  const slide = pptx.addSlide();
  addDistiHeader(slide, pptx, plan, 'FRONTIER DISTRIBUTOR MOTION · 04', 'Closed-loop ecosystem compounding flywheel', plan.flywheelNarrative);
  const flywheel = Array.isArray(plan.flywheel) ? plan.flywheel.slice(0, 6) : [];
  flywheel.forEach((item, index) => {
    const angle = (-90 + index * 60) * Math.PI / 180;
    const x = 6.66 + Math.cos(angle) * 3.55 - 1.08;
    const y = 4.14 + Math.sin(angle) * 2.15 - 0.64;
    const accent = [COLORS.blue, '315DBA', COLORS.purple, COLORS.teal, COLORS.green, COLORS.gold][index];
    box(slide, pptx, { x, y, w:2.16, h:1.28, fill:COLORS.white, line:accent, lineWidth:1.4 });
    text(slide, `0${index + 1}  ${item.stage}`, { x:x + 0.12, y:y + 0.1, w:1.92, h:0.2, fontSize:9.2, bold:true, color:accent, align:'center' });
    text(slide, item.action, { x:x + 0.14, y:y + 0.36, w:1.88, h:0.38, fontSize:6.4, color:COLORS.ink, align:'center', valign:'top' });
    text(slide, item.businessValue, { x:x + 0.14, y:y + 0.79, w:1.88, h:0.3, fontSize:6.2, bold:true, color:COLORS.green, align:'center', valign:'top' });
  });
  slide.addShape(pptx.ShapeType.ellipse, { x:5.16, y:3.15, w:3.0, h:1.92, fill:{color:'102B4E'}, line:{color:COLORS.cyan,width:2} });
  text(slide, 'REACH × FREQUENCY\n× YIELD', { x:5.54, y:3.65, w:2.24, h:0.55, fontSize:16, bold:true, color:COLORS.white, align:'center' });
  box(slide, pptx, { x:2.0, y:6.69, w:9.33, h:0.46, fill:'EAF3FF', line:COLORS.blue });
  text(slide, plan.compoundingModel, { x:2.25, y:6.8, w:8.83, h:0.19, fontSize:8.7, bold:true, color:COLORS.ink, align:'center' });
}

async function generateScaleMotionPpt(plan) {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Microsoft Partner Scale Motion';
  pptx.company = 'Microsoft';
  pptx.subject = 'FY27 Solution Plays and Compound Growth Motion';
  pptx.title = `${plan.partner} Scale Motion`;
  pptx.lang = 'en-US';
  pptx.theme = { headFontFace:'Aptos Display', bodyFontFace:'Aptos', lang:'en-US' };
  addMotionSlide(pptx, plan.motionType === 'disti-frontier-v1' ? distiTemplatePlan(plan) : plan);
  return pptx.write({ outputType:'nodebuffer' });
}

module.exports = require('./scale-motion-screenshot-ppt');