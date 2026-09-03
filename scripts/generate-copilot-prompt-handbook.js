const fs = require('fs');
const path = require('path');
const {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  WidthType,
} = require('docx');

const root = path.join(__dirname, '..');
const output = path.join(root, 'Partner_Portal_All_GitHub_Copilot_Prompts_and_Actions.docx');
const sourceFiles = [
  'c:\\Users\\chenxideng\\AppData\\Roaming\\Code\\User\\workspaceStorage\\514246b32612f253dec011b07242695b\\GitHub.copilot-chat\\chat-session-resources\\f6c15e61-ef82-400b-a158-2f03b6de6863\\call_Q4TJRlkRPyTov9U0v5IvWi0H__vscode-1787020477371\\content.txt',
  'c:\\Users\\chenxideng\\AppData\\Roaming\\Code\\User\\workspaceStorage\\514246b32612f253dec011b07242695b\\GitHub.copilot-chat\\chat-session-resources\\f6c15e61-ef82-400b-a158-2f03b6de6863\\call_xcfX0kEpaSatZj0IhksuubXy__vscode-1787020477372\\content.txt',
  'c:\\Users\\chenxideng\\AppData\\Roaming\\Code\\User\\workspaceStorage\\514246b32612f253dec011b07242695b\\GitHub.copilot-chat\\chat-session-resources\\f6c15e61-ef82-400b-a158-2f03b6de6863\\call_0O9oVHXu0lS4ZU0VeGv6oO7q__vscode-1787020477373\\content.txt',
  'c:\\Users\\chenxideng\\AppData\\Roaming\\Code\\User\\workspaceStorage\\514246b32612f253dec011b07242695b\\GitHub.copilot-chat\\chat-session-resources\\f6c15e61-ef82-400b-a158-2f03b6de6863\\call_RiE5wsCge2W0T6uGcYE0DpRW__vscode-1787020477374\\content.txt',
];

const C = {
  ink: '16324A', blue: '0067B8', cyan: '00A4A6', green: '107C10', red: 'C50F1F',
  purple: '5B5FC7', gray: '526579', paleBlue: 'EAF4FB', paleGreen: 'EAF7ED',
  paleRed: 'FDEBEC', paleGray: 'F4F6F8', white: 'FFFFFF', line: 'D7DEE5', dark: '102138',
};
const CONTENT_WIDTH = 9026;

const groups = [
  {
    date: '2026-07-29', turns: 'Main session 0–2', category: 'Foundation & Deployment',
    title: 'Create a new Partner Portal and put it on the server',
    prompt: '“Create a new site for the GCPS GCR HK Partners domain. Match the reference sign-in style, add Microsoft AD sign-in and Partner registration options. Then deploy it to my server.”',
    intent: 'Create the first production-capable portal rather than a static concept page.',
    actions: ['Created the gcps-gcr-hk-partners application directory and initial HTML/CSS/JavaScript.', 'Added Node.js/Express startup configuration and package dependencies.', 'Created PowerShell deployment scripts and a systemd unit.', 'Uploaded files to the Azure Linux VM, installed production dependencies and started the service.', 'Added a Caddy reverse-proxy entry and checked the local health endpoint.'],
    files: ['gcps-gcr-hk-partners/login.html', 'gcps-gcr-hk-partners/styles.css', 'gcps-gcr-hk-partners/server.js', 'deploy-gcps-site.ps1', 'gcps-gcr-hk-partners.service'],
    validation: 'Service active, Node port responding, Caddy configuration valid, public route reachable.',
  },
  {
    date: '2026-07-29', turns: 'Main session 8–15', category: 'DNS & Production Routing',
    title: 'Use the correct production domain',
    prompt: '“Use this domain… Change it to gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com.”',
    intent: 'Move from a temporary/path-based route to the dedicated Azure DNS hostname.',
    actions: ['Updated the Caddy host block to the approved FQDN.', 'Removed or replaced incorrect/NXDOMAIN host entries.', 'Aligned Entra redirect configuration with the final hostname.', 'Validated Caddy before reload and checked the production URL.'],
    files: ['Caddyfile', 'switch-gcps-domain.sh', 'cleanup-gcps-caddy.sh', 'gcps-gcr-hk-partners/.env'],
    validation: 'caddy validate, systemctl reload caddy, HTTPS request to the final hostname.',
  },
  {
    date: '2026-07-29', turns: 'Main session 16–20', category: 'Identity & Registration',
    title: 'Fix Entra sign-in and add registration',
    prompt: '“Add a registration page. Entra ID sign-in is not responding. After Entra authorization, check whether the user selected a Partner organization; if not, guide them to select one, store it in MySQL, then redirect to Home.”',
    intent: 'Turn authentication into a complete onboarding and authorization workflow.',
    actions: ['Created a dedicated registration page and navigation between sign-in and registration.', 'Initialized MSAL, handled redirect results and acquired tokens.', 'Added server-side JWT/JWKS validation rather than trusting browser claims.', 'Created MySQL registration storage and registration APIs.', 'Redirected users according to registration and approval state.', 'Created the authenticated Home page.'],
    files: ['login.html', 'register.html', 'app.js', 'server.js', '.env.example'],
    validation: 'Login and registration pages return 200; valid token reaches registration API; registered active user reaches Home.',
  },
  {
    date: '2026-07-29', turns: 'Main session 19–20', category: 'Identity & Registration',
    title: 'Support company-email users without Entra ID',
    prompt: '“If a user does not have Entra ID, tell them to register with a company email. Add name, company, email and other registration fields.”',
    intent: 'Provide a second controlled identity path for external partner users.',
    actions: ['Added local registration and login forms.', 'Rejected common personal-email domains.', 'Hashed passwords with bcrypt and stored no plaintext password.', 'Added pending/active/disabled account state.', 'Created server-side sessions and logout behavior.', 'Integrated both account types into a normalized portal account.'],
    files: ['login.html', 'register.html', 'app.js', 'server.js'],
    validation: 'Company email works after approval; personal email is rejected; password hash only; logout clears the session.',
  },
  {
    date: '2026-07-29', turns: 'Main session 21–29', category: 'Homepage Story',
    title: 'Build the Home page from the FY27 deck and speaker notes',
    prompt: '“Use slides 1–7 and 20 from this deck. Design the page and connect Microsoft’s story with the slide notes so partners immediately understand and feel the impact. Put the key image first and include the eight GTM conversations.”',
    intent: 'Transform internal strategy material into a compelling, navigable partner narrative.',
    actions: ['Extracted deck content, slide images and speaker-note context.', 'Reorganized the story into platform, conversations, GTM and actions.', 'Replaced weak recreated diagrams with selected original source images.', 'Added eight conversation priorities and impact-oriented narrative.', 'Removed incorrect Playbook branding and unrelated navigation.', 'Deployed and visually checked the revised Home page.'],
    files: ['home.html', 'home.css', 'assets/deck/*'],
    validation: 'Production page contains the selected source visuals, all eight conversations and no obsolete Playbook language.',
  },
  {
    date: '2026-07-29', turns: 'Main session 27', category: 'Information Architecture',
    title: 'Unify navigation and add Specialization and Solution Build pages',
    prompt: '“Do not split the top navigation; merge it into Home. Add two new pages: Specialization Status Tracking and Solution Build.”',
    intent: 'Evolve the site from a landing page into a multi-workspace partner application.',
    actions: ['Created hash-based page navigation and active-state handling.', 'Added new workspace renderers for Specialization and Solution Build.', 'Reused shared authentication, partner context and page shell.', 'Added page-specific content and responsive behavior.'],
    files: ['home.html', 'home.js', 'home.css'],
    validation: 'Navigation switches pages without losing identity or partner context; direct hashes render the correct workspace.',
  },
  {
    date: '2026-07-29', turns: 'Main session 30–40', category: 'Specialization Tracking',
    title: 'Rebuild Specialization from slides 27–29',
    prompt: '“The Specialization content must follow slides 27–29. Show the Frontier Transformation Engineer certification process as the original screenshot. Keep only certification progress, use gradient headings, a light technology-style progress panel, four ASP inputs and a separate DP-600 section.”',
    intent: 'Replace generic content with the exact qualification model and a measurable readiness view.',
    actions: ['Used the original specialization and engineer-process visual assets.', 'Created qualification counters and progress calculations.', 'Separated Frontier Engineer and DP-600 progress.', 'Added the four specialization work areas and required inputs.', 'Standardized gradient titles and fixed clipped descenders such as “g”.', 'Adjusted typography and responsive sizing through multiple user feedback turns.'],
    files: ['home.html', 'home.css', 'assets/deck/specialization-slide-27.png', 'assets/deck/frontier-engineer-badge-process.png'],
    validation: 'Required counts match the source material; headings render without clipping; inputs remain usable on desktop and mobile.',
  },
  {
    date: '2026-07-29', turns: 'Main session 41–54', category: 'Progress & Audit',
    title: 'Store progress updates in MySQL with HKT timestamps',
    prompt: '“Each section needs an Add Progress action. Save entries in the database, automatically add GMT+8 time, show them in Updates/Logs, and make saved remarks immutable.”',
    intent: 'Create an auditable progress history rather than temporary browser notes.',
    actions: ['Created specialization_progress_updates and related indexes.', 'Added authenticated create/read APIs scoped by Partner and section.', 'Recorded author email and database timestamp.', 'Rendered HKT timestamps in the UI.', 'Redesigned Add Progress and Logs placement based on repeated feedback.', 'Removed test records and prevented ordinary users from editing historical remarks.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Entry survives refresh, has author/time, appears only in the correct Partner scope and cannot be silently changed.',
  },
  {
    date: '2026-07-30', turns: 'Main session 55–68', category: 'Technical Roadmap',
    title: 'Create Technical Roadmap & Strategic Planning from the correct PPT',
    prompt: '“Add a page before Specialization called Technical Roadmap & Strategic Planning. Use the specified FY27 Asia ACR Growth Plan deck, including the correct pages, notes and SI/SSP/Disti focus.”',
    intent: 'Create a governed FY27 partner planning workspace grounded in internal source material.',
    actions: ['Located and read the specified PowerPoint rather than using an assumed file.', 'Extracted partner profile, account team, specialization, skilling, offerings and GTM content.', 'Built editable planning tables and dropdown taxonomies.', 'Added HKT change logs for every saved modification.', 'Added solution-area and specialization option lists.', 'Converted Key Point content to English and aligned layouts with other pages.'],
    files: ['home.html', 'home.js', 'server.js', 'technical roadmap tables in MySQL'],
    validation: 'The page reflects the correct deck, preserves edits after refresh and records who changed what.',
  },
  {
    date: '2026-07-30', turns: 'Main session 60–65', category: 'Technical Roadmap',
    title: 'Create dependent Solution Area and Specialization selectors',
    prompt: '“The first column is Specialization. Choose Azure, Modern Work or Security, then show the correct specialization options for that solution area. Add expected acquisition date.”',
    intent: 'Prevent free-text planning errors and standardize the plan against Microsoft taxonomies.',
    actions: ['Created controlled Solution Area lists.', 'Added dependent Specialization dropdown values.', 'Added expected and actual achievement dates.', 'Adjusted row-add behavior and table column sizing.', 'Preserved nonstandard legacy values safely during migration.'],
    files: ['home.html', 'home.js', 'server.js'],
    validation: 'Changing Solution Area refreshes valid options; dates persist; legacy rows remain visible.',
  },
  {
    date: '2026-07-30', turns: 'Main session 69–79', category: 'Administration',
    title: 'Build a multi-tenant Admin page',
    prompt: '“Develop an Admin page where I can choose the ten partners and see all of each partner’s content, including Technical Roadmap, progress, users and access history.”',
    intent: 'Give Microsoft administrators a cross-tenant operational view while preserving ordinary-user isolation.',
    actions: ['Created superadmin middleware and admin-only APIs.', 'Added the ten-partner selector and aggregated partner data.', 'Added user approval, role, status and partner authorization controls.', 'Added access-event history and pagination.', 'Fixed missing Authorization headers on Admin requests.', 'Added partner-specific progress summaries and null-safe rendering.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Superadmin can switch tenants; ordinary user receives 403; empty/null Partner data does not crash the page.',
  },
  {
    date: '2026-07-30', turns: 'Main session 72–94', category: 'UX Refinement',
    title: 'Make planning tables compact, icon-driven and consistent',
    prompt: '“Paginate records, narrow columns, put Add at the end/below each table, replace actions with icons, merge Market/SU, use month selection and keep examples consistent.”',
    intent: 'Turn dense planning forms into a repeatable operational interface.',
    actions: ['Added independent pagination controls.', 'Changed text actions to accessible edit/delete/add icons.', 'Adjusted column proportions and responsive overflow.', 'Merged fields and normalized example values.', 'Changed Timing to month input.', 'Added tooltips and accessible labels for icon actions.'],
    files: ['home.html', 'home.css', 'home.js'],
    validation: 'No header overlap, consistent icon hit areas, five/ten row pagination works, mobile tables scroll safely.',
  },
  {
    date: '2026-07-30', turns: 'Main session 83–94', category: 'Skilling & Offer Planning',
    title: 'Simplify Skilling planning and standardize Partner Offerings',
    prompt: '“Keep only the final two Skilling tables. Add examples and the official Skilling Hub. Make Conversation selectable. For Offerings use Offer name, IP/Service Offer type, Solution Area, PSA and GTM Priority.”',
    intent: 'Keep only actionable planning fields and constrain them to approved business options.',
    actions: ['Removed unused planning tables.', 'Added official resource links and placeholders that are not saved as data.', 'Created controlled Conversation, Offer Type, Solution Area and PSA selectors.', 'Renamed fields and merged Market/SU.', 'Updated persistence and legacy payload handling.'],
    files: ['home.html', 'home.js', 'server.js'],
    validation: 'Only approved options are saved; examples do not become records; old data still loads.',
  },
  {
    date: '2026-07-30', turns: 'Main session 95–101', category: 'Admin Configuration',
    title: 'Configure required row counts by Partner',
    prompt: '“In Admin, configure how many rows each partner must fill in each Technical Planning table. Delete unused empty rows, keep one blank row, calculate Completed and place the plus button consistently.”',
    intent: 'Make completion requirements partner-specific and measurable.',
    actions: ['Added requirement configuration and completion counters.', 'Trimmed unused blank rows while retaining one editable row.', 'Separated required count from completed count.', 'Moved add controls to a consistent table footer position.', 'Applied configuration to Partner and Admin views.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Configured counts drive UI completion; empty tables remain editable; populated rows are preserved.',
  },
  {
    date: '2026-07-30', turns: 'Main session 100–114', category: 'Authorization Workflow',
    title: 'Admin assigns Partner access after registration',
    prompt: '“Users type their company name at registration; Admin assigns the actual Partner. All users, including SSO, need approval for one or more Partners. Without authorization they can only see Home.”',
    intent: 'Separate user-provided company identity from trusted tenant authorization.',
    actions: ['Changed registration from trusted Partner selection to free-text company name.', 'Added partners_json and Admin multi-partner assignment.', 'Normalized permissions for Entra and local accounts.', 'Restricted page/API access when no Partner was assigned.', 'Added Partner switching only for authorized accounts.', 'Added superadmin exceptions and updated logout redirect.'],
    files: ['server.js', 'app.js', 'register.html', 'home.html'],
    validation: 'Changing request payload cannot grant another Partner; unassigned users see Home only; Admin assignment persists.',
  },
  {
    date: '2026-07-30', turns: 'Main session 106–114', category: 'Planning Workflow',
    title: 'Require four Partner conversation priorities and support Save Draft',
    prompt: '“Partners must choose four Conversation priorities with the correct GTM Priority. Add Save Draft so incomplete work can be stored without submission.”',
    intent: 'Support real planning behavior: incomplete drafts first, governed submission later.',
    actions: ['Created four distinct conversation rows and dependent GTM options.', 'Added draft storage separate from submitted/locked plans.', 'Allowed incomplete draft persistence.', 'Added submit-time completeness checks.', 'Added PSA selection values and workflow status.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Draft survives refresh; duplicate/invalid conversations are rejected; submission enforces requirements.',
  },
  {
    date: '2026-07-31', turns: 'Main session 117–128', category: 'Content, Tenancy & Logs',
    title: 'Update conversations from the correct deck and harden Partner isolation',
    prompt: '“Update this Conversation section from the attached FY27 Customer Conversations deck. The user must only see the Partner assigned in Admin. Logs should be visible only to Admin.”',
    intent: 'Align content with the latest source and close horizontal authorization gaps.',
    actions: ['Located the correct PPT and replaced conversation content.', 'Added dependent Conversation-to-GTM filtering.', 'Reviewed Partner predicates across APIs.', 'Changed ordinary-user scope to server-assigned Partner.', 'Moved logs out of Partner pages into Admin.', 'Fixed multi-tenant issuer/tenant handling for Microsoft users.'],
    files: ['home.html', 'home.js', 'server.js', 'assets/deck/platform-web-iq.png'],
    validation: 'Partner A token cannot retrieve Partner B data; Admin retains cross-tenant visibility; source content matches the deck.',
  },
  {
    date: '2026-08-03', turns: 'Main session 129–141', category: 'Navigation & Specialization',
    title: 'Add quick navigation and connect planned Specializations',
    prompt: '“Add a left-side quick navigation button on every page. In Specialization Status, separately show the Specializations planned in Technical Planning and track SPD, Performance, Certification and Audit.”',
    intent: 'Make long operational pages navigable and connect planning data to execution data.',
    actions: ['Created a fixed collapsible page-outline navigator.', 'Loaded planned Specializations from Technical Roadmap.', 'Separated Frontier Transformation Specialization from planned solution specializations.', 'Added four readiness checks and audit-date gating.', 'Corrected SDP to SPD everywhere.', 'Normalized missing legacy values to prevent NaN progress.', 'Redesigned each specialization as a two-column readiness/remarks row.'],
    files: ['home.html', 'home.css', 'home.js', 'server.js'],
    validation: 'Quick links scroll to headings; 0/4 through 4/4 calculate correctly; audit date unlocks only after prerequisites.',
  },
  {
    date: '2026-08-03', turns: 'Main session 142–146', category: 'Solution Build',
    title: 'Create Prioritized Partner Offerings and Win Cases',
    prompt: '“Design Solution Build with Offering name, highlights and the full roadmap. Require customer name, estimated ACR and annual total. Add at least three Win Cases and an Add Win Case action.”',
    intent: 'Move prioritized plans into measurable build and customer outcome execution.',
    actions: ['Created solution_build_offerings and related data structures.', 'Mapped Technical Roadmap records by stable roadmap_record_id.', 'Added Offering overview, milestones, evidence uploads and required fields.', 'Added Win Case collections and completion logic.', 'Added create/update APIs and validation.', 'Connected completion to executive progress summaries.'],
    files: ['server.js', 'home.html', 'home.js', 'data/solution-build-uploads'],
    validation: 'Required fields block incomplete completion; new Win Cases persist; the same Offering remains linked after refresh.',
  },
  {
    date: '2026-08-03', turns: 'Main session 147–153', category: 'Marketing & Responsive UI',
    title: 'Add Marketing Event/Enablement and responsive page behavior',
    prompt: '“Add a Marketing Event/Enablement page after Solution Build. Track enablement activities, photos and progress. Make all pages responsive without stretching too wide.”',
    intent: 'Connect skilling plans to actual events and evidence while keeping the application usable at all widths.',
    actions: ['Created Marketing Event, remarks and photo tables/APIs.', 'Added event cards, progress, upload and navigation.', 'Fixed navigation overlap and gradient text clipping.', 'Added flag-only language controls.', 'Introduced bounded responsive max-width behavior.', 'Validated desktop and mobile overflow.'],
    files: ['server.js', 'home.html', 'home.css', 'data/marketing-event-uploads'],
    validation: 'Events persist, uploads are authorized, 375px/1440px layouts have no incoherent overlap.',
  },
  {
    date: '2026-08-03', turns: 'Main session 155–175', category: 'Admin, Files & Progress',
    title: 'Align Admin progress, add the 11-stage build model and improve file workflows',
    prompt: '“Admin status must match the Partner pages. Solution Build should show its current stage from Planning through optimization. Beautify file uploads, allow cards to collapse and summarize progress at the top.”',
    intent: 'Provide one consistent progress definition across operational and executive views.',
    actions: ['Reused Specialization calculations in Admin summaries.', 'Created an 11-stage Solution Build progress model.', 'Added null-safe nested data normalization.', 'Redesigned file inputs and filename display.', 'Added collapsible Offering/Event cards and top-level summaries.', 'Added Add Offering and shared proposal upload behavior.', 'Derived later stages automatically from completed build/win-case evidence.'],
    files: ['server.js', 'home.html', 'home.css', 'home.js'],
    validation: 'Admin totals match Partner cards; uploads work; card summary equals visible detail; null payloads do not crash.',
  },
  {
    date: '2026-08-03', turns: 'Main session 165–170', category: 'Admin Calendar',
    title: 'Replace raw content configuration with editable cadence calendars',
    prompt: '“Remove Content Config from Admin and add two calendar tables like the screenshot. Every cell can be added or changed; show two weeks side by side with a technology-style floating design.”',
    intent: 'Replace raw JSON administration with a usable operational schedule.',
    actions: ['Removed the Admin JSON editor.', 'Created two-week cadence schedule storage and APIs.', 'Built editable weekday/time-grid cells and color categories.', 'Added a new 10:00–10:30 row without changing other content.', 'Added independent user pagination.', 'Fixed a Roadmap log bug caused by reading global state instead of the selected Partner.'],
    files: ['server.js', 'home.html', 'home.css', 'home.js'],
    validation: 'All cells save and reload; side-by-side layout remains usable with horizontal scroll; selected Partner data is used.',
  },
  {
    date: '2026-08-03', turns: 'Main session 171–175', category: 'SPD/ASP Integration',
    title: 'Show each Partner’s SPD/ASP report and schedule weekly synchronization',
    prompt: '“Add a visible button for each Partner to view its SPD/ASP status report. Strictly map the ten source files to the ten Partner accounts and schedule weekly updates.”',
    intent: 'Bring externally generated readiness reports into the correct tenant safely.',
    actions: ['Created a fixed source-to-partner report map.', 'Added an authenticated /api/spdasp-report endpoint.', 'Copied Unicode source names into ASCII staging filenames.', 'Uploaded all ten reports to a remote incoming directory.', 'Atomically replaced the active report directory and retained backups.', 'Registered a Monday 10:30 Windows Scheduled Task and logging.'],
    files: ['sync-spdasp-reports.ps1', 'register-spdasp-sync.ps1', 'server.js', 'spdasp-status.html'],
    validation: 'Exactly 10 files required; hashes emitted; any failure leaves the previous set active; each account receives only its report.',
  },
  {
    date: '2026-08-05', turns: 'Main session 176–183', category: 'Guidance & Story',
    title: 'Add contextual Tips and strengthen the Home story',
    prompt: '“Add expandable Tips for Offer writing, Skilling and Conversation priorities. Enrich the Home page from internal materials, keep images unchanged, clarify the storyline and reduce typography one size.”',
    intent: 'Help partners enter better data and understand why each planning step matters.',
    actions: ['Added contextual expandable guidance panels.', 'Documented IP Offer versus Service Offer expectations.', 'Added internal/distributor/customer event guidance.', 'Added Partner-type and business-focus conversation guidance.', 'Rewrote Home as mission → workstreams → revenue motion → actions.', 'Adjusted typography and footer branding.'],
    files: ['home.html', 'home.css'],
    validation: 'Tips expand without shifting/overlapping controls; Home source images remain unchanged; narrative appears in all supported languages.',
  },
  {
    date: '2026-08-05', turns: 'Main session 184–190', category: 'Cross-workspace Mapping',
    title: 'Map Technical Planning Skilling records into Enablement projects',
    prompt: '“Keep detailed Quarterly Skilling rows in Technical Planning, but create a new project in the Enablement page for each row.”',
    intent: 'Preserve planning detail while turning each plan into an execution object.',
    actions: ['Kept Technical Planning as the source of truth.', 'Mapped each skilling record to a stable Enablement project.', 'Displayed project progress separately from planning fields.', 'Maintained synchronization on create/update/delete.', 'Avoided duplicating source data into disconnected cards.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Each planning row creates one corresponding project; updates remain linked; refresh does not duplicate projects.',
  },
  {
    date: '2026-08-06', turns: 'Disti session 0–5', category: 'Distributor Workspace',
    title: 'Add a Disti-only workspace and recruitment-to-pipeline motion',
    prompt: '“Add a Disti Workspace visible only to Synnex HK, TD-Synnex and Lenovo. Follow the referenced content, then keep only the Recruitment-to-Pipeline Motion diagram and use gradient colors.”',
    intent: 'Provide distributor-specific motions without exposing them to the other seven partners.',
    actions: ['Defined the distributor Partner allowlist.', 'Added Disti-only navigation and server middleware.', 'Built the six-stage recruitment-to-pipeline visual.', 'Removed unrelated content based on feedback.', 'Fixed horizontal overflow and responsive card wrapping.', 'Applied the site’s gradient visual language.'],
    files: ['server.js', 'home.html', 'home.css'],
    validation: 'Three distributor tenants see the page; seven other tenants receive no navigation and 403 on direct API access.',
  },
  {
    date: '2026-08-06', turns: 'Disti session 6–9', category: 'Distributor Capability',
    title: 'Add Frontier Distributor Badge and capability score',
    prompt: '“Add a Frontier Distributor Badge section, save the screenshot yourself, and include the Core Capability Framework and distributor capability score requirements.”',
    intent: 'Turn distributor qualification material into a visual readiness area.',
    actions: ['Saved and integrated the supplied visual assets.', 'Added badge/capability sections to Disti Workspace.', 'Fixed clipped heading descenders and scaling.', 'Added activity deletion requested from the production page.'],
    files: ['assets/deck/distributor-capability-score.png', 'home.html', 'home.css'],
    validation: 'Images load in production, text remains complete, delete action persists.',
  },
  {
    date: '2026-08-07', turns: 'Disti session 10–12', category: 'Action Management',
    title: 'Add a prominent collapsible action-required notice',
    prompt: '“Add an important reminder to Technical Roadmap. Put the fold button at the far right and allow clicking the whole box to hide or show it.”',
    intent: 'Make time-sensitive partner actions visible without permanently consuming page space.',
    actions: ['Added an Action Required notice above the workflow.', 'Added collapsible state and right-aligned control.', 'Made the full notice clickable without double-triggering.', 'Validated desktop/mobile overflow and rerender persistence.'],
    files: ['home.html', 'home.css', 'home.js'],
    validation: 'One click toggles once; control remains at the far right; no horizontal overflow.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 0', category: 'Report Synchronization',
    title: 'Update all Partner SPD/ASP files with strict mapping',
    prompt: '“Update the files from this path on the website. They must be strictly aligned to each different Partner.”',
    intent: 'Run the production synchronization with no cross-tenant file mix-up.',
    actions: ['Validated the exact ten-file set.', 'Applied the fixed source/target mapping.', 'Uploaded and atomically activated the report directory.', 'Logged each mapping and hash.', 'Later reran the same operation on request.'],
    files: ['sync-spdasp-reports.ps1', 'spdasp-sync.log'],
    validation: '10/10 successful; no missing/unexpected/duplicate mapping; prior set retained on error.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 1–18', category: 'Resources Center',
    title: 'Build a Resources Center with protected decks',
    prompt: '“Develop a new Resources Center matching the existing light design. Put product decks there, allow filters, and let Admin upload and configure files and descriptions.”',
    intent: 'Create a shared, searchable resource library for every approved Partner.',
    actions: ['Created Resources Center navigation, cards and filters.', 'Added resource_decks database storage and Admin CRUD APIs.', 'Added PDF upload limits and UUID filenames.', 'Parsed document content to draft an attractive description.', 'Changed scope from per-tenant to global based on feedback.', 'Built list/edit/delete dialogs and priority filters.', 'Simplified navigation and icon controls.'],
    files: ['server.js', 'home.html', 'home.css', 'tools/generate-resource-decks.js', 'data/resource-deck-uploads'],
    validation: 'All approved Partners see global resources; only Admin can modify; filters and download work after refresh.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 2–4, 17–18', category: 'Protected Media',
    title: 'Fix images and PDF previews that fail under authentication',
    prompt: '“The image is broken. It still cannot open. The preview on the right shows an error.”',
    intent: 'Fix a production-only authentication issue rather than masking it with static URLs.',
    actions: ['Used browser network evidence to identify 401 responses.', 'Recognized that img/iframe requests do not attach the custom Bearer token.', 'Changed the front end to authenticated fetch → Blob → object URL.', 'Revoked object URLs after use.', 'Kept direct unauthenticated file URLs protected.'],
    files: ['home.html', 'home.js', 'server.js'],
    validation: 'Authenticated preview works; direct unauthenticated request remains 401; repeated previews do not leak object URLs.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 12–16', category: 'Document Intelligence',
    title: 'Generate resource descriptions from uploaded PDF content',
    prompt: '“Generate the description automatically from the uploaded document. It must be attractive and targeted. Change upload to PDF, add filtering and simplify each item into a row with edit/delete actions.”',
    intent: 'Reduce manual content entry while keeping descriptions grounded in uploaded material.',
    actions: ['Changed upload acceptance to PDF only.', 'Used pdf-parse to extract text and page count.', 'Generated a content-based introduction aligned to selected priorities.', 'Added Admin metadata edit/delete dialogs.', 'Added Conversation and GTM filtering.', 'Removed the preview when requested without removing upload intelligence.'],
    files: ['server.js', 'reporting/resource helpers', 'home.html', 'package.json'],
    validation: 'Wrong file types rejected; extracted description uses document content; list and filters update after save.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 19–31', category: 'Event Calendar',
    title: 'Add a global Event Calendar with auto-save',
    prompt: '“Add an Event Calendar under the cadence schedule. Each day can contain event name, date/time and Partner organization. It is global for all Partners and must auto-save.”',
    intent: 'Create a shared operational calendar linked to Enablement activities.',
    actions: ['Created monthly calendar rendering and navigation.', 'Added event create/edit/delete dialog and Partner color coding.', 'Linked events to existing Workshop/Enablement plans.', 'Changed scope to global rather than per Partner.', 'Fixed premature dialog close so save completes before refresh.', 'Verified database persistence rather than only DOM state.'],
    files: ['server.js', 'home.html', 'home.css', 'home.js'],
    validation: 'Create/edit/delete persists after refresh; global entries appear for all approved Partners.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 21–32', category: 'Deletion & Legacy Data',
    title: 'Make project deletion permanent and fix legacy IDs',
    prompt: '“Clicking the red X must delete the Skilling Project permanently. Refresh must not bring it back. Deleting above must also delete the activity below.”',
    intent: 'Make deletion behavior consistent across linked planning and execution records.',
    actions: ['Traced DOM IDs, API payloads and affectedRows.', 'Found legacy projects without stable recordId.', 'Stopped using temporary array-index IDs for deletion.', 'Added stable source/index identity handling and backend fallback.', 'Deleted linked Workshop cards, remarks, photo records and data consistently.', 'Verified against the real production API and database.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Database row removed, linked UI removed, refresh does not restore it, unrelated projects remain.',
  },
  {
    date: '2026-08-10', turns: 'Resources session 33–34', category: 'Executive Reporting',
    title: 'Generate a weekly progress report from Monday 09:00 HKT',
    prompt: '“Add a Report button to Admin. Select one Partner or All Partners. Compare today’s status with Monday 09:00 and include every change, update and completion.”',
    intent: 'Create a repeatable executive delta report rather than a full data dump.',
    actions: ['Created admin_report_snapshots and admin_reports.', 'Captured normalized weekly baseline state.', 'Diffed current and baseline records by stable keys.', 'Classified new, updated and completed changes.', 'Generated an A4 PDF with executive summary and detailed sections.', 'Archived report metadata and files.', 'Added an eye-catching Report control in Admin.'],
    files: ['reporting.js', 'server.js', 'home.html', 'data/admin-reports'],
    validation: 'Same state produces no false changes; Partner/All scopes work; all displayed times use HKT.',
  },
  {
    date: '2026-08-13 / 17', turns: 'Final session 0–4', category: 'Production Operations',
    title: 'Rerun and verify the Partner report synchronization',
    prompt: '“Upload these files separately by Partner account. Run it again.”',
    intent: 'Repeat the established production operation with the newest source set.',
    actions: ['Reran validation and mapping.', 'Used ASCII staging for the Chinese source filename.', 'Uploaded all ten files.', 'Atomically swapped directories and logged checksums.', 'Confirmed the scheduled process remained ready.'],
    files: ['sync-spdasp-reports.ps1', 'spdasp-sync.log'],
    validation: '10/10 reports activated; fixed mapping unchanged; no partial set exposed.',
  },
  {
    date: '2026-08-17', turns: 'Final session 5–8', category: 'Table Productivity',
    title: 'Add table expansion and row-level copy',
    prompt: '“Add an expand button to each Technical Roadmap table. In the popup, let me copy the first column one row at a time. Keep the compact original table style.”',
    intent: 'Improve work with dense planning tables without permanently widening the page.',
    actions: ['Added per-table expand controls outside the table header.', 'Created a scrollable dialog with the full table.', 'Added row-level copy buttons for the first column.', 'Reverted unwanted sticky/hover layout changes.', 'Fixed overlay and button positioning issues.'],
    files: ['home.html', 'home.css', 'home.js'],
    validation: 'Expand control visible, dialog does not overlap, each row copies only its own first cell.',
  },
  {
    date: '2026-08-17', turns: 'Final session 9', category: 'Offering Data Quality',
    title: 'Constrain Offering fields to planned priorities',
    prompt: '“Core/Frontier and Conversation/SPF Pillar in Prioritized Partner Offerings can only select values from Partner Conversation Priorities.”',
    intent: 'Keep downstream Offerings aligned to the approved upstream plan.',
    actions: ['Replaced free-text values with dependent selectors.', 'Loaded valid priorities from the Partner plan.', 'Preserved compatible existing values.', 'Updated validation and save payloads.'],
    files: ['home.html', 'home.js', 'server.js'],
    validation: 'Only planned priorities selectable; saved values persist and appear in Solution Build.',
  },
  {
    date: '2026-08-17', turns: 'Final session 10–11', category: 'Data Recovery',
    title: 'Recover Synnex HK Technical Roadmap after locking',
    prompt: '“Why did Synnex HK Technical Roadmap data disappear after it was locked? Find it and restore it.”',
    intent: 'Recover production data without overwriting the wrong version or affecting other tenants.',
    actions: ['Performed read-only inspection of draft, submitted and workflow records.', 'Found the latest complete payload in the correct Roadmap version.', 'Identified incorrect read priority after lock.', 'Restored display from the valid record and corrected selection logic.', 'Verified other Partner records were unchanged.'],
    files: ['server.js', 'technical_roadmap_plans', 'technical_roadmap_drafts', 'technical_roadmap_workflows'],
    validation: 'Synnex data restored; lock/unlock no longer blanks it; other nine Partners unchanged.',
  },
  {
    date: '2026-08-17', turns: 'Final session 12–16', category: 'PSA Filtering',
    title: 'Filter Roadmap and Solution Build by PSA',
    prompt: '“Add a PSA filter at the top right. Show only this PSA’s Offer cards, and make the top Offering Progress follow the same filter.”',
    intent: 'Give each PSA a focused operational and executive view.',
    actions: ['Added All plus named PSA filter options.', 'Returned spsaAssigned from the backend API.', 'Applied one predicate to detail cards and top progress summaries.', 'Fixed hidden-card layout so filtered items truly leave the flow.', 'Kept selected Partner and authorization behavior unchanged.'],
    files: ['server.js', 'home.html', 'home.js'],
    validation: 'Visible card count equals filtered summary count for All and every PSA.',
  },
  {
    date: '2026-08-17', turns: 'Final session 17–18', category: 'Distributor Compliance',
    title: 'Add a highly visible red Distributor requirement notice',
    prompt: '“Add this expectation below the Distributor process diagram. Make it very prominent, red and marked as REQUIRED.”',
    intent: 'Make a critical qualification expectation impossible to miss.',
    actions: ['Added a dedicated compliance notice below the process visual.', 'Applied pale-red background, deep-red border, REQUIRED label and emphasized copy.', 'Preserved responsive layout and Distributor-only visibility.'],
    files: ['home.html', 'home.css'],
    validation: 'Notice is visually prominent, readable and restricted to the Disti workspace.',
  },
  {
    date: 'Cross-session', turns: 'Multiple terminal/Continue/Try Again turns', category: 'Deployment Engineering',
    title: 'Continue deployment, diagnose remote command failures and verify production',
    prompt: '“Continue.” / “Try Again.” / Terminal completion notifications after upload, sudo, service restart or public verification.',
    intent: 'Carry long-running deployment and diagnostics through to a verified end state.',
    actions: ['Read terminal completion output instead of assuming success.', 'Fixed PowerShell quoting, CRLF and nested Bash issues.', 'Base64-encoded multiline remote Bash before plink execution.', 'Used staging, backup, service restart and health checks.', 'Compared local/remote hashes and public fingerprints.', 'Avoided declaring completion when only file transfer had succeeded.'],
    files: ['deploy-gcps-now.ps1', 'deploy-gcps-full.ps1', 'sync-spdasp-reports.ps1'],
    validation: 'Exit code, systemd active, local health, Caddy validation, public health and feature fingerprint all checked.',
  },
  {
    date: 'Cross-session', turns: 'Many visual correction turns', category: 'Visual QA',
    title: 'Iterate typography, gradients, spacing, icons and responsive layout',
    prompt: 'Examples: “Too ugly”, “font too large”, “gradient color”, “navigation overlaps”, “letters are clipped”, “page exploded”, “move this button to the far right”.',
    intent: 'Converge the application on a consistent operational design through concrete visual feedback.',
    actions: ['Used computed CSS and viewport tests to find winning selectors.', 'Fixed later CSS rules that overrode intended layouts.', 'Standardized gradient headings, line-height and descender space.', 'Replaced text commands with icon controls and accessible labels.', 'Set responsive breakpoints before navigation overlap.', 'Tested narrow mobile and wide desktop widths.', 'Reverted changes that did not match the requested interaction.'],
    files: ['home.html', 'home.css', 'styles.css'],
    validation: 'No incoherent overlap or horizontal overflow; labels complete; controls remain accessible.',
  },
  {
    date: 'Cross-session', turns: 'Security-related turns', category: 'Security Engineering',
    title: 'Enforce identity, tenant and file boundaries on the server',
    prompt: 'Combined security intent: SSO users see only assigned companies; ordinary users cannot access Admin; protected resources require authenticated access; all users require approval.',
    intent: 'Prevent horizontal and vertical privilege escalation in a multi-tenant portal.',
    actions: ['Validated Entra tokens with JWKS, audience, issuer and tenant checks.', 'Normalized Entra and local accounts into portalAccount.', 'Created requirePartnerAccess, requireDistiAccess and requireSuperadmin boundaries.', 'Resolved Partner scope from approved account records.', 'Added Partner predicates to database reads/writes.', 'Protected files behind authorized API routes.', 'Recorded access events and failures.'],
    files: ['server.js', 'app.js'],
    validation: 'Wrong tenant/role/scope returns 401/403; direct protected file request fails; valid scoped request succeeds.',
  },
  {
    date: 'Cross-session', turns: 'Database-related turns', category: 'Database Engineering',
    title: 'Evolve MySQL schema as the product grew',
    prompt: 'Implicit across feature prompts: every saved plan, progress update, file, event, account, session, workflow and report must persist in the database.',
    intent: 'Move every important workflow from temporary browser state into durable, queryable records.',
    actions: ['Created registration, local user, session and access-event tables.', 'Created Specialization, Roadmap, Solution Build and Marketing Event tables.', 'Created resources, cadence, workflow, report and snapshot tables.', 'Used InnoDB, utf8mb4, unique keys and partner indexes.', 'Added conditional ALTER/backfill logic for evolving fields.', 'Used parameterized mysql2/promise operations and connection pooling.'],
    files: ['server.js', 'reporting.js', 'schema.sql'],
    validation: 'Empty and existing databases initialize; legacy rows remain readable; saves survive restart and refresh.',
  },
  {
    date: 'Cross-session', turns: 'Content and asset turns', category: 'Source-grounded Content',
    title: 'Use original PPT content, notes and screenshots instead of invented material',
    prompt: 'Repeated direction: use the correct deck, exact pages, original diagrams and speaker notes; do not write generic or unrelated content.',
    intent: 'Maintain business credibility and traceability to Microsoft internal source material.',
    actions: ['Located the exact source file and page range.', 'Extracted slide text, notes and images.', 'Used original visuals where recreation reduced quality.', 'Mapped source content into Portal sections and dropdown taxonomies.', 'Removed unsupported copy and corrected terminology such as SPD.', 'Kept product content and operational input fields separate.'],
    files: ['assets/deck/*', 'assets/partner-offer-menu/*', 'home.html'],
    validation: 'Displayed claims and images trace to supplied material; no invented target or certification requirement.',
  },
  {
    date: 'Cross-session', turns: 'All four sessions', category: 'Copilot Working Method',
    title: 'The reusable prompt-to-production method',
    prompt: 'A consolidated high-quality version: “Background, desired behavior, scope, business rules, acceptance criteria and constraints. Locate the owning code path, make the smallest change, run the narrowest validation, deploy through staging, and do not stop until production evidence is available.”',
    intent: 'Convert the organic 258-turn journey into a repeatable partner development method.',
    actions: ['Located code before editing.', 'Formed a falsifiable local hypothesis.', 'Made small changes and immediately validated.', 'Used real browser/API/database evidence.', 'Kept unrelated worktree changes untouched.', 'Deployed and verified the user-visible result.', 'Recorded failures as reusable engineering lessons.'],
    files: ['Entire gcps-gcr-hk-partners application and deployment toolchain'],
    validation: 'Every major feature has a controlling code path, persisted state, authorization rule, focused check and production verification.',
  },
];

const borders = {
  top: { style: BorderStyle.SINGLE, size: 2, color: C.line },
  bottom: { style: BorderStyle.SINGLE, size: 2, color: C.line },
  left: { style: BorderStyle.SINGLE, size: 2, color: C.line },
  right: { style: BorderStyle.SINGLE, size: 2, color: C.line },
};

function tr(text, options = {}) {
  return new TextRun({ text, font: 'Microsoft JhengHei', size: 21, color: C.ink, ...options });
}

function p(text, options = {}) {
  return new Paragraph({
    spacing: { after: 105, line: 300 },
    ...options,
    children: [tr(text, options.run || {})],
  });
}

function h(text, level, pageBreakBefore = false) {
  return new Paragraph({
    heading: level,
    pageBreakBefore,
    spacing: { before: level === HeadingLevel.HEADING_1 ? 0 : 150, after: 125 },
    children: [new TextRun({ text, font: 'Microsoft JhengHei', bold: true, color: level === HeadingLevel.HEADING_1 ? C.blue : C.ink })],
  });
}

function bullet(text, reference = 'bullets') {
  return new Paragraph({
    numbering: { reference, level: 0 }, spacing: { after: 65, line: 280 }, children: [tr(text)],
  });
}

function callout(label, text, fill = C.paleBlue, labelFill = C.blue) {
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA }, columnWidths: [1650, 7376],
    rows: [new TableRow({ children: [
      new TableCell({
        borders, width: { size: 1650, type: WidthType.DXA }, shading: { fill: labelFill, type: ShadingType.CLEAR },
        margins: { top: 110, bottom: 110, left: 110, right: 110 },
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: label, bold: true, color: C.white, font: 'Microsoft JhengHei', size: 18 })] })],
      }),
      new TableCell({
        borders, width: { size: 7376, type: WidthType.DXA }, shading: { fill, type: ShadingType.CLEAR },
        margins: { top: 110, bottom: 110, left: 150, right: 150 }, children: [p(text, { spacing: { after: 0, line: 280 } })],
      }),
    ] })],
  });
}

function promptBox(text) {
  return new Paragraph({
    spacing: { before: 70, after: 130, line: 270 },
    shading: { fill: C.paleGray, type: ShadingType.CLEAR },
    border: {
      left: { style: BorderStyle.SINGLE, size: 12, color: C.purple, space: 8 },
      top: { style: BorderStyle.SINGLE, size: 1, color: C.line },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: C.line },
      right: { style: BorderStyle.SINGLE, size: 1, color: C.line },
    },
    indent: { left: 180, right: 120 },
    children: [new TextRun({ text, font: 'Microsoft JhengHei', size: 19, color: C.dark, italics: true })],
  });
}

function groupPage(group, index) {
  const children = [
    h(`${String(index + 1).padStart(2, '0')}｜${group.title}`, HeadingLevel.HEADING_1, true),
    new Paragraph({ spacing: { after: 150 }, children: [
      new TextRun({ text: `${group.category.toUpperCase()}  ·  ${group.date}  ·  ${group.turns}`, font: 'Arial', size: 16, bold: true, color: C.purple }),
    ] }),
    callout('提示詞目的', group.intent),
    h('代表性原始提示詞', HeadingLevel.HEADING_2),
    promptBox(group.prompt),
    h('GitHub Copilot 實際做了什麼', HeadingLevel.HEADING_2),
    ...group.actions.map((item) => bullet(item)),
    h('主要程式與資料位置', HeadingLevel.HEADING_2),
    ...group.files.map((item) => bullet(item, 'files')),
    callout('驗證證據', group.validation, C.paleGreen, C.green),
    h('如何改寫成更好的可重用提示詞', HeadingLevel.HEADING_2),
    p(`背景：目前要處理「${group.title}」。目標：${group.intent} 範圍：${group.files.join('、')}。請先定位控制行為的程式路徑，再做最小可測試修改；完成後依序驗證授權、資料持久化、桌面/手機 UI、服務健康與 production 可見結果。不要修改無關檔案，不要輸出或提交任何密碼、token 或真實憑證。`),
  ];
  return children;
}

function rawAppendix() {
  const children = [
    h('附錄 A｜全部 258 回合原始提示詞與 Copilot 結果索引', HeadingLevel.HEADING_1, true),
    p('以下內容直接來自四個本機 GitHub Copilot session 的只讀匯出。它包含功能提示、視覺微調、Continue/Try Again、terminal completion notification，以及 Copilot 的結果摘要。正文已將重複微調合併成大型提示詞群組；本附錄保留原始順序以供追溯。'),
    callout('資料範圍', '主建置 session 191 回合；Disti session 13 回合；Resources/Reporting session 35 回合；最終維運 session 19 回合；合計 258 回合。', C.paleBlue, C.blue),
  ];
  let page = 0;
  for (const [fileIndex, file] of sourceFiles.entries()) {
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `Source export unavailable: ${file}`;
    const lines = raw.split(/\r?\n/);
    for (let start = 0; start < lines.length; start += 34) {
      const chunk = lines.slice(start, start + 34);
      children.push(h(`原始匯出 ${fileIndex + 1}.${Math.floor(start / 34) + 1}`, HeadingLevel.HEADING_2, page > 0 || start > 0));
      children.push(new Table({
        width: { size: CONTENT_WIDTH, type: WidthType.DXA }, columnWidths: [CONTENT_WIDTH],
        rows: [new TableRow({ children: [new TableCell({
          borders, width: { size: CONTENT_WIDTH, type: WidthType.DXA },
          shading: { fill: 'F7F8FA', type: ShadingType.CLEAR },
          margins: { top: 80, bottom: 80, left: 90, right: 90 },
          children: chunk.map((line) => new Paragraph({
            spacing: { after: 15, line: 190 },
            children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 12, color: '323E4D' })],
          })),
        })] })],
      }));
      page += 1;
    }
  }
  return children;
}

const children = [
  new Paragraph({ spacing: { before: 850, after: 220 }, children: [new TextRun({ text: 'PARTNER FRONTIER TRANSFORMATION', font: 'Arial', size: 22, bold: true, color: C.purple })] }),
  new Paragraph({ spacing: { after: 220 }, children: [new TextRun({ text: '生成 Partner Portal 的全部 GitHub Copilot 提示詞與執行說明', font: 'Microsoft JhengHei', size: 48, bold: true, color: C.ink })] }),
  new Paragraph({ spacing: { after: 350 }, children: [new TextRun({ text: '從 258 個實際回合整理：每個大型提示詞、Copilot 修改內容、資料庫與部署工作、驗證證據', font: 'Microsoft JhengHei', size: 27, color: C.blue })] }),
  callout('文件定位', '這是一份提示詞與執行紀錄手冊。正文把功能相近的微調合併為大型提示詞群組，逐一說明 GitHub Copilot 做了什麼；附錄保留全部 session 匯出，確保每個原始回合可追溯。'),
  new Paragraph({ spacing: { before: 500, after: 90 }, children: [new TextRun({ text: '版本 1.0  |  2026-08-18', font: 'Microsoft JhengHei', size: 20, color: C.gray })] }),
  p('安全說明：文件中的密碼、token、tenant、資料庫憑證與敏感帳號均不應以真值展示。原始 session 索引只保留工具已截斷的摘要。'),
  new Paragraph({ children: [new PageBreak()] }),
  h('如何閱讀本文件', HeadingLevel.HEADING_1),
  p('每個大型提示詞頁包含六個區塊：提示詞目的、代表性原句、Copilot 實際完成的工作、主要程式/資料位置、驗證證據，以及可重用的高品質提示詞版本。這比只列提示詞更適合培訓，因為學員能看懂「一句需求」如何變成前端、API、資料庫、權限、部署和測試。'),
  h('資料來源與統計', HeadingLevel.HEADING_2),
  bullet('2026-07-29 至 2026-08-17，共 10 個工作日。'),
  bullet('4 個 GitHub Copilot session，共 258 個回合。'),
  bullet('主建置 session：191 回合；Disti：13；Resources/Reporting：35；最終維運：19。'),
  bullet('主要控制檔：server.js、home.html、home.js、home.css、deploy-gcps-now.ps1、sync-spdasp-reports.ps1。'),
  callout('合併規則', '字體大小、間距、按鈕位置、漸層、Continue/Try Again 等短提示不會各自占一章；它們被合併到對應的大型功能或 Visual QA/Deployment Engineering 章節，同時完整保留在附錄。', C.paleRed, C.red),
  new Paragraph({ children: [new PageBreak()] }),
  h('目錄', HeadingLevel.HEADING_1),
  new TableOfContents('目錄', { hyperlink: true, headingStyleRange: '1-2' }),
  p('在 Microsoft Word 中於目錄上按右鍵，選擇「更新功能變數」及「更新整個目錄」，即可顯示最終頁碼。'),
];

groups.forEach((group, index) => children.push(...groupPage(group, index)));
children.push(...rawAppendix());

const doc = new Document({
  creator: 'GitHub Copilot',
  title: 'Partner Portal All GitHub Copilot Prompts and Actions',
  subject: 'Complete prompt handbook and execution record for the Partner Portal',
  styles: {
    default: { document: { run: { font: 'Microsoft JhengHei', size: 21, color: C.ink }, paragraph: { spacing: { line: 295 } } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Microsoft JhengHei', size: 34, bold: true, color: C.blue }, paragraph: { spacing: { before: 150, after: 175 }, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Microsoft JhengHei', size: 25, bold: true, color: C.ink }, paragraph: { spacing: { before: 170, after: 110 }, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Microsoft JhengHei', size: 22, bold: true, color: C.purple }, paragraph: { spacing: { before: 130, after: 90 }, outlineLevel: 2 } },
    ],
  },
  numbering: {
    config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480, hanging: 260 } } } }] },
      { reference: 'files', levels: [{ level: 0, format: LevelFormat.BULLET, text: '–', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480, hanging: 260 } } } }] },
    ],
  },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1000, right: 1440, bottom: 1000, left: 1440, header: 500, footer: 500 } } },
    footers: { default: new Footer({ children: [new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 4 } },
      tabStops: [{ type: 'right', position: 9026 }],
      children: [
        new TextRun({ text: 'Partner Portal · GitHub Copilot Prompt Handbook', font: 'Microsoft JhengHei', size: 16, color: C.gray }),
        new TextRun({ text: '\t' }), new TextRun({ text: '第 ', font: 'Microsoft JhengHei', size: 16, color: C.gray }),
        new TextRun({ children: [PageNumber.CURRENT], size: 16, color: C.gray }), new TextRun({ text: ' 頁', font: 'Microsoft JhengHei', size: 16, color: C.gray }),
      ],
    })] }) },
    children,
  }],
});

Packer.toBuffer(doc).then((buffer) => {
  fs.writeFileSync(output, buffer);
  console.log(`Created ${output}`);
  console.log(`Major prompt groups: ${groups.length}`);
  console.log(`Raw source exports: ${sourceFiles.length}`);
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});