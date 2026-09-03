const path = require('path');
const pptxgen = require(path.join(__dirname, '..', 'gcps-gcr-hk-partners', 'node_modules', 'pptxgenjs'));

const pptx = new pptxgen();
pptx.defineLayout({ name: 'CUSTOM_WIDE', width: 13.333, height: 7.5 });
pptx.layout = 'CUSTOM_WIDE';
pptx.author = 'Charles Deng';
pptx.company = 'Microsoft';
pptx.subject = 'Partner Portal GitHub Copilot complete prompt summary';
pptx.title = 'Partner Portal：258 個 GitHub Copilot 提示詞的五頁總結';
pptx.lang = 'zh-TW';
pptx.theme = { headFontFace: 'Microsoft JhengHei', bodyFontFace: 'Microsoft JhengHei', lang: 'zh-TW' };

const root = path.join(__dirname, '..');
const A = {
  login: path.join(root, 'ppt-assets', 'login-hero-crop.png'),
  loginSummary: path.join(root, 'ppt-assets', 'login-hero-summary.png'),
  register: path.join(root, 'ppt-assets', 'register-card-crop.png'),
  platform: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'platform-web-iq.png'),
  engineer: path.join(root, 'gcps-gcr-hk-partners', 'assets', 'deck', 'levelup-fte-three-steps.png'),
};
const C = {
  ink: '12233F', navy: '183A5A', blue: '0067B8', cyan: '00A4A6', teal: '2AAE9B',
  violet: '6954C6', magenta: 'C239B3', coral: 'E85D5D', gold: 'F4B400', white: 'FFFFFF',
  paper: 'F7FAFC', ice: 'EAF4FB', mint: 'E7F6F2', lilac: 'F0EDFB', gray: '617287',
  line: 'CCD8E3', dark: '091525', paleRed: 'FDECEC',
};
const shadow = () => ({ type: 'outer', color: C.ink, blur: 4, offset: 2, angle: 135, opacity: 0.13 });

function footer(slide, number, dark = false) {
  slide.addText('PARTNER FRONTIER TRANSFORMATION · COPILOT PROMPT SUMMARY', {
    x: 0.55, y: 7.15, w: 5.2, h: 0.16, margin: 0, fontSize: 8.2, bold: true,
    charSpacing: 0.8, color: dark ? 'B6CAE1' : C.gray,
  });
  slide.addText(`${number}/5`, { x: 12.15, y: 7.12, w: 0.6, h: 0.2, margin: 0, align: 'right', fontSize: 9, bold: true, color: dark ? 'B6CAE1' : C.gray });
}

function heading(slide, text, subtitle, number, dark = false) {
  slide.addText(text, { x: 0.62, y: 0.38, w: 12, h: 0.58, margin: 0, fontSize: 27, bold: true, color: dark ? C.white : C.ink });
  slide.addText(subtitle, { x: 0.64, y: 1.04, w: 11.8, h: 0.34, margin: 0, fontSize: 12.2, color: dark ? 'B6CAE1' : C.gray });
  footer(slide, number, dark);
}

function pill(slide, text, x, y, w, color, fill) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h: 0.36, rectRadius: 0.08, fill: { color: fill }, line: { color: fill } });
  slide.addText(text, { x: x + 0.06, y: y + 0.085, w: w - 0.12, h: 0.15, margin: 0, align: 'center', fontSize: 8.8, bold: true, color });
}

function card(slide, x, y, w, h, title, body, accent, fill = C.white, titleSize = 14, bodySize = 9.8) {
  slide.addShape(pptx.ShapeType.rect, { x, y, w, h, fill: { color: fill }, line: { color: C.line, width: 0.8 }, shadow: shadow() });
  slide.addShape(pptx.ShapeType.rect, { x, y, w: 0.07, h, fill: { color: accent }, line: { color: accent } });
  slide.addText(title, { x: x + 0.22, y: y + 0.18, w: w - 0.38, h: 0.3, margin: 0, fontSize: titleSize, bold: true, color: C.ink, fit: 'shrink' });
  slide.addText(body, { x: x + 0.22, y: y + 0.59, w: w - 0.38, h: h - 0.74, margin: 0, fontSize: bodySize, color: C.gray, valign: 'top', fit: 'shrink' });
}

function browser(slide, image, x, y, w, h, label) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.06, fill: { color: C.white }, line: { color: C.line }, shadow: shadow() });
  slide.addShape(pptx.ShapeType.rect, { x, y, w, h: 0.3, fill: { color: 'E9EEF4' }, line: { color: 'E9EEF4' } });
  ['E85D5D', 'F4B400', '2AAE9B'].forEach((color, index) => slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.14 + index * 0.18, y: y + 0.095, w: 0.08, h: 0.08, fill: { color }, line: { color } }));
  slide.addText(label, { x: x + 0.66, y: y + 0.075, w: w - 0.82, h: 0.13, margin: 0, fontFace: 'Consolas', fontSize: 7, color: C.gray });
  slide.addImage({ path: image, x: x + 0.04, y: y + 0.35, w: w - 0.08, h: h - 0.39, sizing: { type: 'cover', w: w - 0.08, h: h - 0.39 } });
}

function notes(slide, lines) { slide.addNotes(lines.map((text) => ({ text }))); }

// 1 — Scope, journey and outcome
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  slide.addText('258 個提示詞回合，\n如何生成一個 Production Partner Portal', {
    x: 0.68, y: 0.76, w: 5.15, h: 1.4, margin: 0, fontSize: 30, bold: true, color: C.white,
  });
  slide.addText('4 個 GitHub Copilot sessions\n10 個工作日 · 47 個大型提示詞群組', {
    x: 0.72, y: 2.38, w: 4.75, h: 0.72, margin: 0, fontSize: 13.5, bold: true, color: '9FE1D5',
  });
  const stats = [['47', '大型提示詞'], ['258', '全部回合'], ['10', 'Partner 組織'], ['8+', '工作區']];
  stats.forEach((s, index) => {
    const x = 0.72 + (index % 2) * 2.45;
    const y = 3.22 + Math.floor(index / 2) * 1.22;
    slide.addText(s[0], { x, y, w: 1.2, h: 0.55, margin: 0, fontSize: 31, bold: true, color: [C.blue, C.violet, C.teal, C.coral][index] });
    slide.addText(s[1], { x: x + 1.0, y: y + 0.18, w: 1.15, h: 0.25, margin: 0, fontSize: 11, bold: true, color: 'D7E4F3' });
  });
  pill(slide, '2026/07/29 → 2026/08/17', 0.72, 5.93, 2.45, C.dark, C.teal);
  slide.addText('需求 → 實作 → 驗證 → Azure VM 部署 → Production 排錯 → 自動化營運', {
    x: 0.72, y: 6.48, w: 4.85, h: 0.32, margin: 0, fontSize: 11.5, bold: true, color: 'B6CAE1',
  });
  browser(slide, A.loginSummary, 5.72, 0.78, 6.95, 5.72, 'production Partner Portal — value proposition');
  footer(slide, 1, true);
  notes(slide, [
    '本頁覆蓋完整資料範圍：主建置 session 191 回合、Disti 13、Resources/Reporting 35、最終維運 19，合計 258。',
    '時間線：7/29 建站與登入；7/30–31 規劃、Admin、多租戶；8/3–5 執行工作區；8/6–10 Disti、Resources、同步與報表；8/13–17 維運、資料恢復與篩選。',
    '最終產品不是靜態網站，而是支援兩種登入、十家 Partner、MySQL 持久化、Admin 管理、檔案、報表與 Azure VM 部署的 production application。',
  ]);
}

// 2 — All 47 groups mapped to 8 workstreams
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  heading(slide, '47 個大型提示詞，完整歸納為八大工作流', '每個短提示、視覺微調、Continue/Try Again 都已合併到所屬工作流，原始 258 回合保留在 Word 附錄。', 2);
  const streams = [
    ['01 建站與內容', '建站/域名；Home 故事；PPT 原圖與 notes；導航；多語言；視覺 QA', C.blue],
    ['02 身分與授權', 'Entra/MSAL；公司信箱；註冊審批；Partner 指派；多租戶；Superadmin', C.violet],
    ['03 Technical Roadmap', 'Partner profile；Specialization 選擇；Conversation/GTM；Skilling；Offer；Draft/Submit/Lock', C.magenta],
    ['04 執行工作區', 'Specialization；Frontier Engineer；DP-600；Solution Build；Win Case；Enablement；Disti', C.coral],
    ['05 Admin 與營運', '十家 Partner；用戶/權限；Access history；Cadence；Event Calendar；PSA filter；提醒', C.gold],
    ['06 資料與檔案', 'MySQL schema；Progress/Logs；HKT；Upload；PDF Resources；Protected preview；Legacy IDs', C.teal],
    ['07 部署與自動化', 'PowerShell；staging；systemd；Caddy；Base64/CRLF；health；SPD/ASP 10/10；排程', C.navy],
    ['08 報表與排錯', 'Monday 09:00 baseline；PDF；圖片 401；刪除復活；鎖定丟資料；CSS 覆蓋；Production recovery', C.ink],
  ];
  streams.forEach((item, index) => {
    const x = 0.7 + (index % 4) * 3.13;
    const y = 1.52 + Math.floor(index / 4) * 2.45;
    card(slide, x, y, 2.82, 1.95, item[0], item[1], item[2], index < 4 ? C.white : C.paper, 13.2, 9.6);
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 2.15, y: 6.12, w: 9.05, h: 0.58, rectRadius: 0.06, fill: { color: C.ink }, line: { color: C.ink } });
  slide.addText('覆蓋：產品需求 · UI/UX · API · MySQL · Security · GitHub · Azure VM · Automation · Reporting · Recovery', {
    x: 2.45, y: 6.31, w: 8.45, h: 0.19, margin: 0, align: 'center', fontSize: 10.3, bold: true, color: C.white,
  });
  notes(slide, [
    '47 群組的完整名稱已保存在 Partner_Portal_All_GitHub_Copilot_Prompts_and_Actions.docx；本頁按功能責任合併。',
    '工作流 1 包含建站、正確域名、首頁 deck、資訊架構、source-grounded content、responsive visual corrections。',
    '工作流 2 包含 Entra、JWKS、local account、bcrypt、pending/active/disabled、partners_json、Partner scope、Disti/Superadmin middleware。',
    '工作流 3–4 包含全部 Roadmap、Specialization、Solution Build、Marketing Event、Disti Workspace 和跨頁資料映射。',
    '工作流 5–8 包含 Admin、Resources、Calendar、SPD/ASP、週報、deployment、security review、data recovery 和故障復盤。',
  ]);
}

// 3 — What Copilot actually did
{
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  heading(slide, 'GitHub Copilot 實際做了什麼', '不是只產生 HTML：Copilot 跨越七個工程層，把需求持續部署到 Production。', 3);
  const layers = [
    ['前端 / UX', '登入、註冊、Home、8+ 工作區、表格/卡片/日曆、responsive、icons、filters、dialogs', C.blue],
    ['Node.js / API', 'Express routes、validation、CRUD、uploads、healthz、protected files、report endpoints', C.violet],
    ['MySQL / Workflow', 'Accounts、sessions、Roadmap、progress、offerings、events、resources、audit、snapshots', C.magenta],
    ['身分 / Security', 'MSAL、JWT/JWKS、bcrypt、Partner scope、Disti/Superadmin、401/403、access events', C.coral],
    ['內容 / Assets', '讀取 PPT、speaker notes、原始圖、Conversation/GTM taxonomy、PDF text extraction', C.gold],
    ['Azure / Deployment', 'VM staging、npm ci/install、systemd、Caddy HTTPS、Base64 Bash、health/fingerprint', C.teal],
    ['Automation / Recovery', 'SPD/ASP 10/10、Scheduled Task、weekly PDF、atomic swap、hash、backup、data restore', C.ink],
  ];
  layers.forEach((item, index) => {
    const left = index < 4;
    const x = left ? 0.72 : 7.0;
    const row = left ? index : index - 4;
    const y = 1.52 + row * 1.23;
    card(slide, x, y, left ? 5.9 : 5.62, 1.02, item[0], item[1], item[2], row % 2 ? C.paper : C.white, 13.3, 9.4);
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 7.0, y: 5.3, w: 5.62, h: 1.32, rectRadius: 0.05, fill: { color: C.dark }, line: { color: C.dark } });
  slide.addText('每次完成的工程閉環', { x: 7.35, y: 5.58, w: 2.0, h: 0.25, margin: 0, fontSize: 14, bold: true, color: '9FE1D5' });
  slide.addText('定位 owning code → 最小修改 → 語法/API/DB/瀏覽器驗證 → 上傳 staging → restart → Caddy/health → 公網功能指紋', {
    x: 7.35, y: 5.98, w: 4.85, h: 0.38, margin: 0, fontSize: 10.4, bold: true, color: C.white, fit: 'shrink',
  });
  notes(slide, [
    '主要程式位置：gcps-gcr-hk-partners/server.js、home.html、home.js、home.css、app.js、reporting.js。',
    '主要部署位置：deploy-gcps-now.ps1、deploy-gcps-full.ps1、gcps-gcr-hk-partners.service、Caddyfile。',
    '主要自動化位置：sync-spdasp-reports.ps1、register-spdasp-sync.ps1、data/admin-reports。',
    'Copilot 同時處理了 production debugging：受保護圖片/PDF 不帶 Bearer token、legacy recordId、CSS selector precedence、draft/submitted read priority、PowerShell CRLF/quote。',
  ]);
}

// 4 — Prompt method and representative prompts
{
  const slide = pptx.addSlide();
  slide.background = { color: C.dark };
  heading(slide, '所有提示詞背後的可重用方法', '大型功能提示詞 + 精準修正提示詞 + 證據驅動的部署提示詞，形成同一個循環。', 4, true);
  const six = [
    ['1 背景', '頁面、角色、現況'], ['2 目標', '使用者最終行為'], ['3 範圍', '可修改模組'],
    ['4 規則', '資料/權限/流程'], ['5 驗收', 'API/DB/UI/刷新'], ['6 限制', 'Secret/相容/無關檔'],
  ];
  six.forEach((item, index) => {
    const x = 0.7 + (index % 3) * 2.15;
    const y = 1.55 + Math.floor(index / 3) * 1.2;
    card(slide, x, y, 1.92, 0.98, item[0], item[1], [C.blue, C.violet, C.teal, C.coral, C.gold, C.magenta][index], C.paper, 12.2, 9.2);
  });
  slide.addShape(pptx.ShapeType.roundRect, { x: 7.25, y: 1.5, w: 5.35, h: 4.62, rectRadius: 0.05, fill: { color: '102138' }, line: { color: '39516C' } });
  slide.addText('代表性大型提示詞', { x: 7.62, y: 1.83, w: 2.3, h: 0.25, margin: 0, fontSize: 15, bold: true, color: '9FE1D5' });
  slide.addText([
    { text: '功能：建立 Roadmap、Specialization、Skilling、Offerings 與四個 Conversation', options: { bullet: true, breakLine: true } },
    { text: '權限：普通使用者只能存取 Admin 指派的 Partner', options: { bullet: true, breakLine: true } },
    { text: '資料：支援 Draft / Submit / Lock，所有修改存 MySQL 並記錄 HKT', options: { bullet: true, breakLine: true } },
    { text: '驗證：401/403、刷新持久化、375/1440px、API 與 DB', options: { bullet: true, breakLine: true } },
    { text: '部署：staging、systemd、Caddy、health；不暴露 secret、不改無關檔案', options: { bullet: true } },
  ], {
    x: 7.62, y: 2.34, w: 4.55, h: 2.58, margin: 0.03, fontSize: 11.5, color: C.white,
    paraSpaceAfterPt: 9, breakLine: false, valign: 'mid',
  });
  pill(slide, 'FRAME', 0.95, 4.45, 1.15, C.dark, C.blue);
  pill(slide, 'LOCATE', 2.27, 4.45, 1.15, C.dark, C.violet);
  pill(slide, 'CHANGE', 3.59, 4.45, 1.15, C.dark, C.magenta);
  pill(slide, 'VALIDATE', 4.91, 4.45, 1.15, C.dark, C.coral);
  slide.addShape(pptx.ShapeType.line, { x: 1.99, y: 4.63, w: 0.28, h: 0, line: { color: '6E829A', width: 2, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 3.31, y: 4.63, w: 0.28, h: 0, line: { color: '6E829A', width: 2, endArrowType: 'triangle' } });
  slide.addShape(pptx.ShapeType.line, { x: 4.63, y: 4.63, w: 0.28, h: 0, line: { color: '6E829A', width: 2, endArrowType: 'triangle' } });
  slide.addText('失敗時：提供 exact error / screenshot / network / DB evidence。\n修正同一控制點，並重跑原本的檢查。', {
    x: 0.95, y: 5.2, w: 5.1, h: 0.58, margin: 0, fontSize: 11.2, bold: true, color: 'D7E4F3', align: 'left',
  });
  pill(slide, '258 回合全部索引在 Word 附錄', 8.42, 5.42, 2.95, C.dark, C.teal);
  notes(slide, [
    '短提示「太醜、字太大、按鈕右移、頁面爆開」在培訓中應改寫為：viewport + 元素 + 實際/預期差異 + 不可改內容 + computed style/overflow 驗證。',
    'Production 排錯提示應分層：DNS/TLS → Caddy → systemd → Node route → auth → DB → frontend。一次提出一個可反證假設。',
    '部署提示應要求 staging、locked dependency、systemd、Caddy validate、local/public health、feature fingerprint、rollback；不得只以「上傳成功」宣告完成。',
  ]);
}

// 5 — Complete outcome, evidence and handoff
{
  const slide = pptx.addSlide();
  slide.background = { color: C.paper };
  heading(slide, '完整成果、驗證與可追溯交付', '五頁只做匯報濃縮；全部 47 個章節與 258 回合仍保存在 Word 手冊。', 5);
  browser(slide, A.register, 0.68, 1.5, 4.0, 4.85, 'production /register');
  const outcomes = [
    ['產品成果', '2 種登入 · 10 Partner · 8+ 工作區 · Admin · Files · Calendar · Weekly Report', C.blue],
    ['安全成果', 'JWT/JWKS · bcrypt · server-side Partner scope · Disti/Superadmin · protected files', C.violet],
    ['資料成果', 'MySQL persisted workflows · audit logs · HKT · snapshots · stable IDs · recovery', C.coral],
    ['部署成果', 'Azure VM · systemd · Caddy HTTPS · staging · Base64 Bash · health/fingerprint', C.teal],
    ['營運成果', 'SPD/ASP 10/10 atomic sync · Scheduled Task · PDF delta report · backups/hashes', C.gold],
  ];
  outcomes.forEach((item, index) => card(slide, 5.05, 1.48 + index * 0.98, 7.58, 0.8, item[0], item[1], item[2], index % 2 ? C.white : C.paper, 12.6, 9.5));
  slide.addShape(pptx.ShapeType.roundRect, { x: 5.05, y: 6.52, w: 7.58, h: 0.42, rectRadius: 0.05, fill: { color: C.ink }, line: { color: C.ink } });
  slide.addText('完整證據：47 大型提示詞章節 · 4 session exports · 80 + 80 + 31 + 67 = 258 回合 · Open XML 驗證 0 錯誤', {
    x: 5.32, y: 6.65, w: 7.05, h: 0.16, margin: 0, align: 'center', fontSize: 9.5, bold: true, color: C.white,
  });
  notes(slide, [
    '完整文件：Partner_Portal_All_GitHub_Copilot_Prompts_and_Actions.docx，至少 89 頁。',
    '文件正文逐章包含：原始提示詞代表句、業務目的、Copilot 實際工作、主要檔案、驗證證據、可重用改寫。',
    '附錄包含四份 session 原始匯出，總數 258，亦包含 Continue、Try Again、terminal notification 和所有視覺微調。',
    '最重要的三個 lesson：授權必須 server-side；資料關聯必須 stable ID；部署成功必須有 production evidence 和 rollback。',
  ]);
}

const output = path.join(root, 'Partner_Portal_Copilot_All_Content_5_Slide_Summary_ZH.pptx');
pptx.writeFile({ fileName: output });
