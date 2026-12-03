import { randomBytes, randomUUID } from 'node:crypto';
import { activationCode, codePattern, exactObject, idPattern, providerUrl, reportingPolicy } from './control-store.js';
import { hashPortalPassword } from './portal-auth.js';
import { Converter } from 'opencc-js/t2cn';

const simplified = Converter({ from: 'twp', to: 'cn' });
export const packageLanguage = value => {
  if (!['en', 'zh', 'zh-CN'].includes(value)) throw new Error('Select English, Traditional Chinese or Simplified Chinese.');
  return value;
};
export const packageText = (language, english, traditional) => language === 'en' ? english
  : language === 'zh-CN' ? simplified(traditional) : traditional;

export function companyBundle(url, installationId = randomUUID()) {
  return { installationId, providerUrl: url, username: 'superadmin',
    temporaryPassword: `${randomBytes(18).toString('base64url')}!aA7`,
    activationCode: activationCode() };
}

export function installGuide(filename, id, language = 'en') {
  packageLanguage(language);
  return packageText(language, `AI Consumption Control Tower - Company installation

1. Extract this ZIP into a private directory. Do not share its credentials.
2. Use a fresh Ubuntu 22.04/24.04 x64 Azure VM with a public IP.
   No purchased domain or website SSL certificate is required.
   In Azure Portal: VM > Properties > Public IP address / DNS name label.
   Set an available DNS name label, save, then copy the complete DNS name
   shown on VM Overview. Use Azure's exact value, including any scope suffix.
   You do not need an Azure DNS zone. VM/public IP/network charges still apply.
   Allow public inbound TCP 80 and 443; restrict SSH 22 to your management IP.
   Do not expose backend port 8096. Allow outbound HTTPS and Ubuntu packages.
3. Run ONE command from this directory in your interactive SSH terminal:

   sudo bash ${filename} --bootstrap company-bootstrap.json

   When prompted, paste the complete Azure DNS name, without https:// or a path.
   An existing custom domain is optional. Do not enter the VM's raw public IP.
   Caddy automatically obtains and renews a publicly trusted HTTPS certificate.
   No certificate upload, root certificate install or browser bypass is needed.
4. Open the HTTPS address printed by the installer, then /ai-finops/login/.
5. Sign in using superadmin-credentials.txt. Change the temporary password.
6. Open Admin > Installation. Enter the code in activation-code.txt and activate.
7. Review the visible reporting switch. Consented status reporting runs every
   five minutes. You can turn it off without stopping the dashboard.

Company installation ID: ${id}
Activation code format: XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX
The 32 characters exclude the three hyphens; every group has eight characters.
The private download is available for seven days after submission.
The license is enabled when issued. Your provider can disable or re-enable it.
After activation,
initial credentials are no longer available from the provider download page.
One activation code is bound to one installation database. Keep that database
and its matching .key file together when backing up or updating the VM.

Mandatory licensing: allow outbound HTTPS to the provider URL in
company-bootstrap.json. A license check runs every 60 seconds, independently of
optional usage reporting. Disabled licenses are blocked on the next check.
Without a successful license renewal, protected use stops within 90 seconds.
Restarting or moving the VM does not create an offline entitlement.
Only login, password rotation and installation recovery remain available.
Checks contain only installation identity, a random instance nonce, a fresh
challenge and version. Signed responses cannot be replayed to renew an old lease.
If disabled, submit a new application with more supporting information.
This stops platform access, not Azure resources, workloads or their billing.
Customers who deliberately modify their VM software may circumvent enforcement;
compilation and online checks are not tamper-proof DRM.

Optional reported data: software version, service duration, estimated active dashboard
time, configuration flags and aggregate Azure subscription/provisioning status
from authorized observations. No Azure tokens, passwords, prompts, resource IDs,
subscription IDs, costs or customer business records are transmitted.
No new Azure resources, Fabric capacity, notification provider or Azure access
permissions are created by this installer. Configure Azure/Fabric separately.
Azure Live application-identity certificates are separate from website SSL
and are not needed to install the platform or use the synthetic Demo.
Provisioning success does not prove resource activity, zero spend or a running
workload. Missing or stale observations remain unknown.

Fabric deployment is a separate, explicitly approved administrator step.
This ZIP includes an extracted fabric-deployment/ folder on your workstation.
Open fabric-deployment/README.md and run Deploy-Fabric.ps1 from that folder;
no privileged copy from the Linux installer is needed. Installed copies remain at
/var/www/ai-token-health-portal/current/deployment/fabric/.
Read fabric-deployment/RUNTIME-SQL.md for the exact runtime certificate and table
permissions. Supply your explicit authentication/application tenants and
existing capacity/workspace/database/Lakehouse IDs; there are no tenant defaults.
The compiled --fabric-postprovision command accepts schemaVersion 1 JSON only
on stdin (maximum 64 KiB), initializes the included SQL schema and creates or
reuses the analysis notebook. Notebook run/status are separate explicit commands.
It does not purchase capacity, reassign workspaces, grant global permissions,
seed business data or automatically schedule jobs. Runtime credentials must be
separate from deployment admin tokens and CLI caches. SQL admin connection
success does not establish runtime identity readiness.
Fresh SQL DDL does not mean OneLake Delta replicas are ready. See
fabric-deployment/MIRROR-READINESS.md: the included analysis resource waits up
to 600 seconds for every required source table before any history write,
without fake seed rows or hiding authorization errors. Existing authored
Notebook definitions are never silently overwritten by name.

VM-to-Fabric runtime connection (v1.5.4 or newer):
After registering the approved workload certificate or managed identity and
granting SQL-item Read plus the exact table permissions, follow the
Connect-FabricRuntime.ps1 instructions in fabric-deployment/README.md.
Run check-only first, then explicitly -Apply. The VM tests its actual service
identity before changing settings, backs up the protected environment and
rolls back a failed service startup. Never send admin tokens or private keys
in the connection JSON. Runtime health must show fabricRuntime.status and
alerts.database as connected; local controlPlane SQLite is not Fabric proof.
The optional -EnableUsage requires a real complete dbo.ai_usage_daily view.
It does not create ingestion data or enable background monitoring.

Policy writeback (v1.5.6 or newer):
Creating/editing a live policy writes directly to dbo.alert_rules and appends
its audit event in one SQL transaction. The transaction verifies an actual
tenant/owner-scoped readback, including the complete policy, version and
enabled flag, before commit. Only then does the API return saved success.
After saving, reload and verify the exact threshold, time zone, schedule and
cooldown; stale edits return HTTP 409, never an overwrite. No browser/local
policy fallback is used. This requires the approved runtime SQL identity and
real Azure sign-in/resource access. A successful TCP 1433 check is not SQL
authentication. Follow RUNTIME-SQL.md; never copy administrator tokens to the VM.

Direct business configuration (v1.5.5 or newer):
The post-provision command also creates the empty configuration and audit tables
from fabric-deployment/business-configuration.sql; it inserts no default values.
For explicit opt-in, set @GrantBusinessConfiguration = 1 in the reviewed manual
runtime-grants.sql template. Then run the same check-only and -Apply commands
with -EnableBusinessConfiguration; require 18 object permissions, not 13.
Open /ai-finops/configuration/ after local portal and Azure Live sign-in.
Explicitly assign configuration.view/configuration.edit to existing non-root
roles as appropriate. These permissions do not grant Azure or SQL access.
Review the example before the first save. Settings are tenant-shared, versioned,
audited and read directly from Fabric SQL. A missing/unavailable document fails
explicitly; there is no local, browser or Demo fallback. A stale revision cannot
overwrite another editor's changes.
Budgets, model input/cache rates, FX and scoring/scenario parameters affect the
authenticated Fabric usage analytics only. Actual Azure billing and Monitor
metrics remain unchanged; no model is automatically routed or workload stopped.
Alert thresholds, schedules and cooldowns remain in the existing Fabric-backed
alert center. Passwords, licensing, private keys and bootstrap stay separate.
Configuration audit is stored in SQL; the existing analysis notebook does not
archive these new tables. Follow the direct-configuration section in README.md.
An authorized administrator's SQL test does not prove VM workload connectivity.

Keep this ZIP and credential files private. Remove temporary-password files
after first-login rotation. Compilation reduces readable source exposure but
does not prevent administrator reverse engineering; frontend JS is inspectable.
`, `AI 消耗控制塔 - 公司安裝手冊

1. 將 ZIP 解壓至私密目錄。請勿分享帳密、啟用碼及 company-bootstrap.json。
2. 準備 Ubuntu 22.04/24.04 x64 Azure VM 及公用 IP。
   不必另購網域或網站 SSL 憑證。到 Azure 入口網站的 VM 公用 IP 設定
   DNS 名稱標籤，複製完整 DNS 名稱（包括 Azure 顯示的範圍尾碼）。
   開放 TCP 80/443；SSH 22 只開放給管理 IP。不要公開後端 8096。
   VM 須能對外連線 HTTPS、Ubuntu 套件及公司引導檔內的授權服務。
   VM、公用 IP 及網絡仍會收費。
3. 在此目錄的互動 SSH 終端執行：

   sudo bash ${filename} --bootstrap company-bootstrap.json

   依提示貼上完整 DNS 名稱，不含 https://、路徑或連接埠。
   可選用現有網域；不可填寫原始公用 IP。
   Caddy 會自動申請及續期 HTTPS 憑證，不需上傳憑證或略過瀏覽器警告。
4. 開啟安裝程式顯示的 HTTPS 網址，再進入 /ai-finops/login/。
5. 使用 superadmin-credentials.txt 中的資料登入，首次登入必須更改密碼。
6. 在管理中心的「安裝啟用」輸入 activation-code.txt 中的啟用碼。
7. 依需要選擇是否每五分鐘回傳精簡的運行狀態；可隨時關閉。

公司安裝 ID：${id}
啟用碼共 32 字元，每組八字元，共四組，以三個 - 連接：
XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX
私密下載連結於提交後七天內有效。授權發出時已啟用，提供者可隨時
停用或重新啟用。完成綁定後，下載頁不再提供初始帳密。
每個啟用碼只綁定一個安裝資料庫；更新或備份時，資料庫及對應 .key
檔必須一併保留。複製或搬移 VM 不會產生新的離線授權。

強制連網授權：每 60 秒驗證一次，獨立於選用的使用情況回傳。
提供者停用授權後，於下一次驗證鎖定；超過 90 秒未能成功續期，
也會停止所有受保護功能，只保留登入、改密碼及安裝恢復入口。
請保持對 company-bootstrap.json 內提供者網址的 HTTPS 連線。
如授權未啟用，請重新申請並提供更多證明資料，或聯絡提供者。
鎖定只停止平台使用，不會停止 Azure 資源、工作負載或相關收費。
客戶若刻意修改自己 VM 的程式，仍可能繞過管控；這不是不可破解的 DRM。

選用回傳：軟件版本、服務時長、估算活躍使用時長、配置狀態及已獲授權
觀測的 Azure 訂閱／資源佈署數量。不傳送密碼、Azure token、prompt、
資源 ID、訂閱 ID、消耗金額或客戶業務紀錄。
強制授權驗證只包含安裝身分、隨機實例識別、隨機驗證挑戰及版本，不受回傳開關控制。
安裝不會自動購買或建立 Azure／Fabric 資源，亦不會授予雲端權限。
Azure Live 的應用程式身分憑證與網站 HTTPS 憑證不同，須另外設定。
資源佈署成功不等於正在運行或沒有費用；缺失或過期的觀測不等於已關閉。

Fabric 佈署是須另行明確批准的管理員步驟。
此 ZIP 在工作站解壓後包含 fabric-deployment/ 資料夾。
開啟 fabric-deployment/README.md，在該資料夾執行 Deploy-Fabric.ps1，
不需以特權從 Linux 安裝程式複製檔案。安裝後亦保留副本於：
/var/www/ai-token-health-portal/current/deployment/fabric/
請另閱讀 fabric-deployment/RUNTIME-SQL.md，確認運行身分憑證及實際資料表權限。
必須明確提供認證／應用租戶及現有容量、工作區、資料庫與 Lakehouse ID，
不會自動選用預設租戶。編譯版 --fabric-postprovision 僅從 stdin 接收
schemaVersion 1 JSON（最多 64 KiB），建立所附 SQL 結構並建立或重用分析筆記本。
執行及查詢筆記本須另行明確下令；不會購買容量、重新分配工作區、授予全域
權限、填入業務資料或自動排程。運行身分須使用獨立憑證，不得沿用管理員
token 或 CLI 快取。管理員 SQL 連線成功，不代表運行身分已驗證。
新的 SQL 結構不代表 OneLake Delta 副本已就緒；請閱讀
fabric-deployment/MIRROR-READINESS.md。所附分析資源最多等待 600 秒，
先確認所有必要來源資料表，再開始寫入歷史；不填入假資料、不隱藏授權錯誤，
亦不會依名稱默默覆寫既有筆記本內容。

VM 連接 Fabric 後臺（v1.5.4 或更新版本）：
先核准獨立的工作負載憑證或受支援的 VM 管理身分，並完成 SQL item Read
及指定資料表權限。依 fabric-deployment/README.md 的
Connect-FabricRuntime.ps1 命令，先執行唯讀檢查，成功後再明確加上 -Apply。
程式以實際服務帳號驗證，不會使用管理員 token 或 CLI 快取；只在成功後
備份並更新受保護設定。服務啟動驗證失敗會回復，不會假裝已連線。
healthz 的 fabricRuntime.status 與 alerts.database 都須為 connected；
controlPlane 的 SQLite 不是 Fabric。不要在連線 JSON 放 token 或私鑰。
只有真實 dbo.ai_usage_daily view 完整可讀時才加 -EnableUsage；
此流程不會填假資料、建立用量來源或自行啟用背景監控。

Policy 直接寫回（v1.5.6 或更新版本）：
真實模式建立／修改 policy 時，直接寫入 dbo.alert_rules，
並在同一 SQL 交易寫入審計。提交前會按真實租戶／擁有人回讀，
核對完整 policy、版本及啟用狀態，全部成功才回覆已儲存。
儲存後重新載入核對閾值、時區、排程及冷卻時間；
舊版本回覆 HTTP 409，不覆蓋其他更改，不改存本機／瀏覽器。
此功能仍須有已核准的後臺 SQL 身分及真實 Azure 登入／資源權限。
TCP 1433 可連通不等於 SQL 已認證。請依 RUNTIME-SQL.md 完成授權，
不得把管理員 token 複製至 VM。

業務配置直連 Fabric（v1.5.5 或更新版本）：
post-provision 同時依 fabric-deployment/business-configuration.sql 建立空的
配置及審計資料表，不會自動寫入範例。明確啟用時，先審核手動
runtime-grants.sql，把 @GrantBusinessConfiguration 設為 1 並套用指定權限。
接著在相同的唯讀檢查及 -Apply 命令加 -EnableBusinessConfiguration，
必須驗證 18 項物件權限，而不是 13 項。
完成本機平台及 Azure Live 登入後開啟 /ai-finops/configuration/。
既有非 root 角色須按需要明確授予 configuration.view/configuration.edit；
平台角色不會授予雲端或 SQL 權限。首次儲存前逐項審核範例。
配置由同租戶共用，每次直接從 Fabric SQL 讀寫，具有版本及審計。
缺配置或無法連線會明確失敗，不用本機、瀏覽器或 Demo 值替代；
版本衝突不能覆蓋其他人的更改。
預算、模型輸入／快取費率、匯率、評分及節省假設，只影響已驗證的
Fabric 用量分析，不改寫 Azure 真實帳單、Monitor 數值，亦不自動切換模型。
告警閾值、排程及冷卻時間仍由既有 Fabric 告警中心管理。
密碼、授權、私鑰及引導設定保持獨立，不放進業務配置。
配置審計保存在 SQL；既有分析筆記本不會封存這些新表。
詳細步驟見 README.md 的業務配置章節。管理員 SQL 測試不能當成 VM 直連證明。

請妥善保管 ZIP；首次更改密碼後刪除臨時密碼檔。
編譯可減少直接暴露後端源碼，但不能防止管理員逆向工程；前端 JS 仍可檢視。
`);
}

export function bootstrapDocument(bundle, telemetryConsent, language = 'en') {
  return { product: 'AI Consumption Control Tower', schema: 2, language: packageLanguage(language), installationId: bundle.installationId,
    providerUrl: bundle.providerUrl, username: bundle.username, temporaryPassword: bundle.temporaryPassword,
    telemetryConsent, reportingPolicy };
}

export async function bootstrapEnvironment(value, production = true) {
  exactObject(value, ['product', 'schema', 'installationId', 'providerUrl', 'username', 'temporaryPassword', 'telemetryConsent', 'reportingPolicy', 'language']);
  if (value.product !== 'AI Consumption Control Tower' || ![1, 2].includes(value.schema)
    || (value.schema === 1 && value.language !== undefined) || !idPattern.test(value.installationId)
    || value.username !== 'superadmin' || typeof value.temporaryPassword !== 'string'
    || Buffer.byteLength(value.temporaryPassword) < 12 || Buffer.byteLength(value.temporaryPassword) > 1024
    || typeof value.telemetryConsent !== 'boolean' || value.reportingPolicy !== reportingPolicy) {
    throw new Error('Invalid company bootstrap document.');
  }
  const url = providerUrl(value.providerUrl, production);
  const language = packageLanguage(value.schema === 1 ? 'en' : value.language);
  const verifier = await hashPortalPassword(value.temporaryPassword);
  return `PORTAL_LOGIN_REQUIRED=true
PORTAL_LOGIN_USERNAME=superadmin
PORTAL_LOGIN_PASSWORD_HASH=${verifier}
PORTAL_INITIAL_PASSWORD_CHANGE=true
CONTROL_EDITION=customer
CONTROL_INSTALLATION_ID=${value.installationId}
CONTROL_PROVIDER_URL=${url}
CONTROL_TELEMETRY_CONSENT=${value.telemetryConsent}
PORTAL_DEFAULT_LANGUAGE=${language}
`;
}

export function normalizeActivationCode(value) {
  if (typeof value !== 'string' || !codePattern.test(value.trim().toUpperCase())) {
    throw new Error('Use a 32-character code in four groups of eight, separated by hyphens.');
  }
  return value.trim().toUpperCase();
}
