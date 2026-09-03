const pptxgen = require('pptxgenjs');
const fs = require('fs');
const path = require('path');

const C = {
  black:'0A0A0A', white:'FFFFFF', panel:'F7F8FC', ink:'101A35', blue:'0067C5',
  purple:'6A3FC6', teal:'008CA6', cyan:'169FD1', line:'D1D6DE', paleBlue:'EAF2FF'
};

const ASSET_FILES = {
  defender:'defender-checkmark.svg',
  copilot:'copilot.png',
  dynamics365:'dynamics-365.svg',
  foundry:'../iq/foundryiq.png',
  copilotStudio:'copilot-studio.svg',
  azure:'azure.svg',
  fabric:'fabric.svg',
  githubCopilot:'github-copilot.png'
};

const TGA_ICONS = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="18" r="8" fill="none" stroke="#0878c9" stroke-width="4"/><path d="M18 49c2-11 9-17 14-17s12 6 14 17M14 52h36" fill="none" stroke="#0878c9" stroke-width="4" stroke-linecap="round"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="27" cy="27" r="16" fill="none" stroke="#7044c6" stroke-width="4"/><path d="m39 39 13 13" fill="none" stroke="#7044c6" stroke-width="5" stroke-linecap="round"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="31" r="6" fill="none" stroke="#0878c9" stroke-width="3"/><circle cx="14" cy="18" r="6" fill="none" stroke="#0878c9" stroke-width="3"/><circle cx="50" cy="18" r="6" fill="none" stroke="#0878c9" stroke-width="3"/><circle cx="32" cy="51" r="6" fill="none" stroke="#0878c9" stroke-width="3"/><path d="m19 22 8 6m18-6-8 6m-5 9v8" fill="none" stroke="#0878c9" stroke-width="3"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M24 9h16M28 9v16L14 49c-3 5 0 8 6 8h24c6 0 9-3 6-8L36 25V9" fill="none" stroke="#0878c9" stroke-width="4" stroke-linejoin="round"/><path d="M21 43h22" stroke="#0878c9" stroke-width="4"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="23" fill="none" stroke="#0878c9" stroke-width="4"/><ellipse cx="32" cy="32" rx="11" ry="23" fill="none" stroke="#0878c9" stroke-width="3"/><path d="M10 32h44" stroke="#0878c9" stroke-width="3"/></svg>`
];

function svgData(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function localAsset(filename) {
  const extension = path.extname(filename).toLowerCase();
  const mimeType = extension === '.png' ? 'image/png' : 'image/svg+xml';
  const filePath = path.join(__dirname, 'assets', 'scale-motion', filename);
  return `data:${mimeType};base64,${fs.readFileSync(filePath).toString('base64')}`;
}

function loadAssets() {
  return Object.fromEntries(Object.entries(ASSET_FILES).map(([key, filename]) => [key, localAsset(filename)]));
}

function addText(slide, value, options) {
  slide.addText(String(value || ''), {
    fontFace:'Aptos', margin:0, fit:'shrink', valign:'mid', color:C.ink,
    breakLine:false, ...options
  });
}

function shape(slide, pptx, type, x, y, w, h, fill, line = fill, radius = 0.05) {
  slide.addShape(type, {
    x, y, w, h, rectRadius:radius,
    fill:{ color:fill }, line:{ color:line, width:0.7 }
  });
}

function lines(value) {
  return String(value || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
}

function compact(value, maxLength) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1).trim()}...` : normalized;
}

function distiTemplatePlan(plan) {
  const stages = Array.isArray(plan.ecosystemStages) ? plan.ecosystemStages : [];
  const segments = Array.isArray(plan.resellerSegments) ? plan.resellerSegments : [];
  const engines = Array.isArray(plan.growthEngines) ? plan.growthEngines : [];
  const kpis = Array.isArray(plan.distiKpis) ? plan.distiKpis : [];
  const equation = Array.isArray(plan.growthEquation) ? plan.growthEquation : [];
  return {
    partner:plan.partner,
    motionType:'disti-frontier-v1',
    tga:stages.slice(0, 5).map(item => ({ title:item.stage })),
    output:'Active 2T reseller ecosystem\nRepeatable Frontier cloud growth',
    plays:segments.slice(0, 4).map((item, index) => ({
      title:item.segment,
      activities:[compact(item.profile, 72), compact(item.motion, 88)].join('\n'),
      products:['Microsoft 365\nEntra | Defender','Microsoft 365 Copilot\nCowork','Power Platform\nCopilot Studio','Azure\nFabric'][index]
    })),
    bands:engines.slice(0, 3).map((item, index) => ({
      title:['SECURE BY DESIGN','AI & AGENT GOVERNANCE','CSP DRIVEN GTM'][index],
      action:compact(item.mandate, 105),
      businessValue:compact(item.outputs, 65)
    })),
    lifecycleSummary:stages.slice(0, 6).map(item => item.stage).join('  ->  '),
    outcomeSummary:equation.map(item => `${item.metric}: ${item.target}`).join('  |  '),
    kpis:kpis.slice(0, 5)
  };
}

function addPicture(slide, data, x, y, w, h) {
  if(data) slide.addImage({ data, x, y, w, h, transparency:0 });
}

function addTgaIcon(slide, pptx, index, x, y, color) {
  slide.addShape(pptx.ShapeType.ellipse, { x, y, w:0.42, h:0.42, fill:{color:C.white}, line:{color,width:1.2} });
  if(index < 4) slide.addShape(pptx.ShapeType.line, { x:x + 0.21, y:y + 0.42, w:0, h:0.39, line:{color:C.blue,width:1.2} });
  addPicture(slide, svgData(TGA_ICONS[index]), x + 0.09, y + 0.09, 0.24, 0.24);
}

function addProductLogos(slide, assets, index, x, y, w) {
  const center = x + w / 2;
  const groups = [
    [{ data:assets.copilot, size:0.58 }],
    [{ data:assets.copilot, size:0.5 }, { data:assets.dynamics365, size:0.5 }, { data:assets.defender, size:0.5 }],
    [{ data:assets.azure, size:0.5 }, { data:assets.foundry, size:0.52 }, { data:assets.copilotStudio, size:0.5 }],
    [{ data:assets.azure, size:0.5 }, { data:assets.fabric, size:0.5 }, { data:assets.githubCopilot, size:0.56 }]
  ];
  const logos = groups[index] || [];
  const gap = 0.15;
  const totalWidth = logos.reduce((sum, logo) => sum + logo.size, 0) + gap * Math.max(0, logos.length - 1);
  shape(slide, { ShapeType:{ roundRect:'roundRect' } }, 'roundRect', x + 0.27, y - 0.08, w - 0.54, 0.78, 'F7FAFD', 'DDE8F0');
  let logoX = center - totalWidth / 2;
  logos.forEach(logo => {
    addPicture(slide, logo.data, logoX, y + (0.6 - logo.size) / 2, logo.size, logo.size);
    logoX += logo.size + gap;
  });
}

function mixColor(from, to, ratio) {
  const channel = offset => Math.round(parseInt(from.slice(offset, offset + 2), 16) * (1 - ratio) + parseInt(to.slice(offset, offset + 2), 16) * ratio).toString(16).padStart(2, '0');
  return `${channel(0)}${channel(2)}${channel(4)}`.toUpperCase();
}

function addTechnologyBackground(slide, pptx) {
  const stops = ['EEF7FF', 'F6F3FF', 'ECFAF6'];
  const columns = 36;
  for(let index = 0; index < columns; index++) {
    const position = index / (columns - 1);
    const segment = Math.min(1, Math.floor(position * 2));
    const ratio = position * 2 - segment;
    const color = mixColor(stops[segment], stops[segment + 1], ratio);
    slide.addShape(pptx.ShapeType.rect, { x:index * 13.333 / columns, y:0, w:13.333 / columns + 0.01, h:6.667, fill:{color}, line:{color,transparency:100} });
  }
  for(let x = 0.25; x < 13.2; x += 0.72) slide.addShape(pptx.ShapeType.line, { x, y:0, w:0, h:6.667, line:{color:'BFD7E8',width:0.35,transparency:72} });
  for(let y = 0.28; y < 6.6; y += 0.58) slide.addShape(pptx.ShapeType.line, { x:0, y, w:13.333, h:0, line:{color:'C8DCE9',width:0.35,transparency:76} });
  slide.addShape(pptx.ShapeType.arc, { x:10.72, y:-0.85, w:3.45, h:3.45, adjustPoint:0.25, rotate:18, fill:{color:'FFFFFF',transparency:100}, line:{color:'77B9D6',width:1.1,transparency:64} });
  slide.addShape(pptx.ShapeType.arc, { x:11.18, y:-0.39, w:2.55, h:2.55, adjustPoint:0.25, rotate:18, fill:{color:'FFFFFF',transparency:100}, line:{color:'8874D1',width:0.9,transparency:70} });
}

function addReferenceSlide(pptx, plan, assets) {
  const slide = pptx.addSlide();
  const isDisti = plan.motionType === 'disti-frontier-v1';
  slide.background = { color:'EEF7FF' };
  addTechnologyBackground(slide, pptx);

  addText(slide, isDisti ? 'FY27 Distributor Ecosystem and Reseller Motion – Hong Kong' : 'FY27 Solution Plays and Motion – Hong Kong', { x:1.3, y:0.17, w:10.7, h:0.35, fontSize:21, bold:true, color:C.ink, align:'center' });

  const leftX=0.07, top=0.73, leftW=3.49;
  shape(slide, pptx, pptx.ShapeType.roundRect, leftX, top, leftW, 4.82, C.panel, C.panel);
  addText(slide, isDisti ? 'RESELLER ACTIVATION MOTION' : 'TGA (within UMM) MOTION', { x:0.42, y:0.94, w:2.82, h:0.24, fontSize:14.5, bold:true, align:'center' });
  slide.addShape(pptx.ShapeType.line, { x:0.36, y:1.42, w:2.82, h:0, line:{color:C.line,width:0.9} });
  const tga = Array.isArray(plan.tga) ? plan.tga.slice(0,5) : [];
  const tgaFallback=['Executive Alignment','Use Case Discovery and Prioritization','Compete','Co-invested PoC','Multi-Country Expansion'];
  for(let index=0; index<5; index++) {
    const y=1.51 + index * 0.66;
    const color=index===1?C.purple:C.blue;
    addTgaIcon(slide,pptx,index,0.36,y,color);
    addText(slide, tga[index]?.title || tgaFallback[index], { x:0.98, y:y + 0.02, w:index===1?1.12:2.16, h:0.35, fontSize:index===1?10.5:12.6, bold:index===1, color:index===1?C.purple:C.ink });
    if(index===1){
      slide.addShape(pptx.ShapeType.chevron,{x:2.28,y:y+0.04,w:1.12,h:0.36,fill:{color:C.purple},line:{color:C.purple}});
      addText(slide,'Unique Value',{x:2.43,y:y+0.14,w:0.66,h:0.12,fontSize:6.4,bold:true,color:C.white,align:'center'});
    }
  }
  shape(slide,pptx,pptx.ShapeType.roundRect,0.22,4.75,3.18,0.64,C.white,C.blue);
  slide.addShape(pptx.ShapeType.ellipse,{x:0.37,y:4.89,w:0.29,h:0.29,fill:{color:C.white},line:{color:C.blue,width:1.1}});
  addText(slide,'OUTPUT',{x:0.77,y:4.82,w:0.8,h:0.17,fontSize:10.6,bold:true,color:C.blue});
  addText(slide,lines(plan.output).map(item=>`•  ${item}`).join('\n'),{x:0.77,y:5.02,w:2.35,h:0.28,fontSize:7.6,valign:'top'});

  const rightX=3.73,rightW=9.47,playTop=0.73,playH=3.22;
  shape(slide,pptx,pptx.ShapeType.roundRect,rightX,playTop,rightW,playH,C.white,C.white);
  addText(slide,isDisti?'DISTRIBUTOR ECOSYSTEM SCALE MOTION':'SCALE MOTION',{x:isDisti?5.28:7.25,y:0.91,w:isDisti?6.38:2.45,h:0.27,fontSize:isDisti?15.5:18.5,bold:true,align:'center'});
  const playW=rightW/4;
  const accents=[C.blue,C.purple,C.teal,C.blue];
  const plays=Array.isArray(plan.plays)?plan.plays.slice(0,4):[];
  for(let index=0;index<4;index++){
    const x=rightX+index*playW;
    slide.addShape(pptx.ShapeType.rect,{x:x+0.1,y:1.27,w:playW-0.2,h:0.045,fill:{color:accents[index]},line:{color:accents[index]}});
    if(index)slide.addShape(pptx.ShapeType.line,{x,y:1.31,w:0,h:2.56,line:{color:C.line,width:0.7}});
    addText(slide,plays[index]?.title||`Solution Play ${index+1}`,{x:x+0.13,y:1.42,w:playW-0.26,h:0.32,fontSize:8.8,bold:true,color:accents[index],align:'center'});
    addText(slide,lines(plays[index]?.activities).map(item=>`•  ${item}`).join('\n'),{x:x+0.25,y:1.76,w:playW-0.5,h:0.62,fontSize:7.1,valign:'top'});
    addProductLogos(slide,assets,index,x,2.55,playW);
    addText(slide,plays[index]?.products||'',{x:x+0.18,y:3.37,w:playW-0.36,h:0.38,fontSize:8.8,align:'center'});
  }

  const bands=Array.isArray(plan.bands)?plan.bands.slice(0,3):[];
  const bandY=[4.03,4.50,5.03];
  for(let index=0;index<3;index++){
    shape(slide,pptx,pptx.ShapeType.roundRect,rightX,bandY[index],rightW,0.42,index===2?C.paleBlue:C.white,index===2?C.paleBlue:C.white);
    addText(slide,['◇','♜','⌁'][index],{x:4.04,y:bandY[index]+0.05,w:0.34,h:0.28,fontSize:16,bold:true,color:index===1?C.purple:C.blue,align:'center'});
    addText(slide,bands[index]?.title||['SECURE BY DESIGN','AI & AGENT GOVERNANCE','CSP DRIVEN GTM'][index],{x:4.58,y:bandY[index]+0.11,w:2.05,h:0.18,fontSize:11.3,bold:true,color:index===1?C.purple:C.ink});
    slide.addShape(pptx.ShapeType.line,{x:6.56,y:bandY[index]+0.07,w:0,h:0.28,line:{color:C.ink,width:1.1}});
    addText(slide,[bands[index]?.action,bands[index]?.businessValue].filter(Boolean).join(' | '),{x:6.83,y:bandY[index]+0.08,w:5.98,h:0.22,fontSize:8.8});
  }

  shape(slide,pptx,pptx.ShapeType.roundRect,0.07,5.63,13.13,0.52,C.blue,C.blue);
  slide.addShape(pptx.ShapeType.ellipse,{x:0.3,y:5.69,w:0.39,h:0.39,fill:{color:C.blue},line:{color:C.white,width:1.4}});
  addText(slide,'◎',{x:0.36,y:5.75,w:0.27,h:0.2,fontSize:13,bold:true,color:C.white,align:'center'});
  addText(slide,plan.lifecycleSummary||'SWO: DISCOVER  →  SHAPE  →  PROVE  →  ADOPT  →  MANAGE',{x:0.88,y:5.72,w:5.9,h:0.16,fontSize:7.5,bold:true,color:C.white,align:'center'});
  addText(slide,'MS: Listen & Consult → Inspire & Design → Empower & Achieve → Realize Value → Manage & Optimize',{x:0.88,y:5.91,w:5.9,h:0.13,fontSize:6.2,bold:true,color:C.white,align:'center'});
  slide.addShape(pptx.ShapeType.line,{x:7.02,y:5.68,w:0,h:0.41,line:{color:C.white,width:1.2}});
  addText(slide,plan.outcomeSummary||'Use Case Discovery  •  PoC  •  Adoption  •  24x7 Managed services',{x:7.24,y:5.78,w:5.55,h:0.2,fontSize:9.5,bold:true,color:C.white,align:'center'});

  shape(slide,pptx,pptx.ShapeType.roundRect,0.11,6.22,13.12,0.37,C.panel,C.panel);
  addText(slide,'▥',{x:0.28,y:6.27,w:0.35,h:0.2,fontSize:15,bold:true,color:C.blue,align:'center'});
  addText(slide,'KPI',{x:1.02,y:6.29,w:0.55,h:0.16,fontSize:11,bold:true});
  addText(slide,(plan.kpis||[]).slice(0,5).map(item=>`${item.name}${item.target?` / ${item.target}`:''}`).join('   •   '),{x:3.75,y:6.28,w:8.35,h:0.18,fontSize:9.1,align:'center'});
}

async function generateScaleMotionPpt(plan) {
  const assets = loadAssets();
  const pptx = new pptxgen();
  pptx.defineLayout({ name:'REFERENCE_2_TO_1', width:13.333, height:6.667 });
  pptx.layout='REFERENCE_2_TO_1';
  pptx.author='Microsoft Partner Scale Motion';
  pptx.company='Microsoft';
  pptx.subject='FY27 Solution Plays and Motion – Hong Kong';
  pptx.title=`${plan.partner} Scale Motion`;
  pptx.lang='en-US';
  pptx.theme={headFontFace:'Aptos Display',bodyFontFace:'Aptos',lang:'en-US'};
  addReferenceSlide(pptx,plan.motionType==='disti-frontier-v1'?distiTemplatePlan(plan):plan,assets);
  return pptx.write({outputType:'nodebuffer'});
}

module.exports={generateScaleMotionPpt};
