import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, BellRing, Bot, ChartNoAxesCombined, Database, Gauge, Layers, LoaderCircle, LogOut, ShieldCheck, SlidersHorizontal, Sparkles, TrendingUp, Zap } from 'lucide-react';
import './styles.css';
import { AlertCenter } from './alerts';
import { Badge, ConsumptionTrend, Dialog, HealthBars, OverviewLayout, portalBase, portalRequest, useWorkspace, WorkspaceShell, type DataSource } from './workspace';
import { categoryKey, componentKey, copy } from './i18n';
import type { Answer, Config, Language } from './types';
import { billingSeries, type BillingRow } from './billing-trends.js';

type Status = 'available' | 'no_data' | 'unsupported' | 'forbidden' | 'throttled' | 'unavailable' | 'not_connected';
interface Period { from: string; to: string; days: number; interval: string; timezone: string; currentDayPartial: boolean }
type Grain = 'PT1M' | 'PT1H' | 'P1D';
type ChartWindow = '1h' | '24h';
const windowMinutes: Record<ChartWindow, number> = { '1h': 60, '24h': 1440 };
interface MinutePeriod {
  from: string; to: string; minutes?: number; hours?: number; days?: number; interval: Grain;
  timezone: string; endExclusive: boolean; currentDayPartial?: boolean;
}
interface Source {
  id: string; provider: string; operation: string; scope: string; status: Status; queriedAt: string; period: Period | MinutePeriod;
  latestObservation?: string | null; message?: string; label?: string; metricName?: string;
  code?: string; stale?: boolean; lastSuccessfulQueryAt?: string;
  membership?: string;
  coverage?: { expectedResources: number; readableResources: number; inventoryComplete: boolean; complete: boolean };
  issues?: { resourceName: string; resourceId: string; subscriptionId: string; status: Status; message: string }[];
  unit?: string | null; aggregation?: string; value?: number | null;
  observedDays?: number; daily?: { date: string; value: number | null }[];
  observedMinutes?: number; observedPoints?: number; samples?: { time: string; value: number | null; reportingResources?: number }[]; observationLagSeconds?: number | null;
  amounts?: { currency: string; amount: number; daily: { date: string; amount: number }[] }[];
  supportedMetrics?: { name: string; unit: string }[];
  rows?: BillingRow[];
}
interface Session {
  configured: boolean; authenticated: boolean; expiresAt: string | null;
  personalTenantId?: string | null;
  identity: { tenantId: string; objectId: string; name: string } | null;
}
interface Tenant { tenantId: string; name: string }
interface Subscription { subscriptionId: string; name: string; state: string; tenantId?: string }
interface Resource { id: string; name: string; kind: string; location: string; resourceGroup: string }
interface AggregateScope {
  level: 'tenant' | 'subscription'; id: string; tenantId: string; subscriptionId: string | null;
  inventoryComplete: boolean; subscriptionCount: number; resourceCount: number; readableResources: number; membership: string;
  subscriptions: (Subscription & { status: Status; message?: string; resourceCount: number | null; readableResources: number;
    amounts: { currency: string; amount: number }[]; costComplete: boolean })[];
  resources: (Resource & { subscriptionId: string; status: Status; message?: string })[];
}
interface LiveDashboard {
  mode: 'azure-live'; tenantId: string; queriedAt: string; period: Period;
  scope?: AggregateScope;
  resource?: { id: string; name: string; kind: string; location: string; owner: string | null; environment: string | null };
  deployments: { name: string; model: string | null; version: string | null; format: string | null; sku: string | null; state: string | null;
    resourceId?: string; resourceName?: string; subscriptionId?: string }[];
  tokenTrend: { date: string; value: number | null }[];
  overview: { observedTokens: number | null; tokenCoverageDays: number; tokenPeriodComplete: boolean; healthScore: null; growthPercent: null; estimatedSavings: null };
  health: { score: null; status: string; message: string };
  recommendations: { category: string; action: string; sourceIds: string[] }[];
  sources: Source[];
}
interface MinuteDashboard {
  mode: 'azure-minute' | 'azure-trend'; tenantId: string; queriedAt: string; period: MinutePeriod;
  resource?: { id: string; name: string }; scope?: AggregateScope; sources: Source[]; message: string;
}
type PointChangeKind = 'initial' | 'added' | 'revised' | 'unchanged' | 'gap';
interface PointChange { time: string; value: number | null; before: number | null; kind: PointChangeKind }
interface RefreshMetric {
  status: Status; observed: number; total: number; initial: boolean; added: number; revised: number;
}
interface RefreshRecord {
  receivedAt: string; queriedAt?: string; interval: Grain; durationMs: number;
  error?: string; metrics: Record<string, RefreshMetric>;
}
const text = {
  en: {
    tenantOverview: 'Tenant overview · all accessible AI resources', subscriptionOverview: 'Subscription overview',
    refreshScope: 'Refresh selected scope', exportScope: 'Export this live scope',
    allResources: 'All AI resources in this subscription', scopeSummary: 'Statistics scope',
    scopeHint: 'Only current AIServices / OpenAI resources visible in the signed-in tenant are included, not all Azure services or the full tenant invoice. Deleted and inaccessible resources may be missing. Missing data is not zero.',
    resourceCount: 'Discovered AI resources', resourcesRead: 'Resource responses (source permissions vary)',
    resourceCoverage: 'Resources read for this source', contributingResources: 'Reporting resources',
    completeScope: 'Complete for discovered resources', partialScope: 'Partial / known subtotal only',
    incompleteInventory: 'Subscription discovery is incomplete; the total resource count is unknown.',
    inspectSubscription: 'View subscription', inspectResource: 'View resource', sourceResource: 'Source resource / subscription',
    billingTrend: 'Daily metered usage trend', measure: 'Chart measure', rawBilling: 'Raw billing records',
    unknownUnit: 'Unit not supplied', chartGaps: 'Missing dates remain gaps. Negative billing adjustments are retained.',
    singlePoint: 'Only one observation. A point is shown; a trend cannot yet be established.',
    startUpdates: 'Start 1-minute updates', stopUpdates: 'Stop 1-minute updates', updating: 'Updating every minute',
    paused: 'Paused', stale: 'Stale: retained previous observations', lastSuccess: 'Last successful data query',
    minuteTitle: 'Minute-by-minute Azure Monitor', minuteMetric: 'Chart metric', minuteQuery: 'Trend query time',
    minuteHint: 'Native Monitor metrics. Missing buckets are gaps; real zeros stay visible. Generic service calls are not tokens.',
    granularity: 'Chart granularity', minuteGrain: '1 min', hourGrain: '1 hour', dayGrain: '1 day',
    completedWindow: 'Completed buckets only. Displayed in Hong Kong time (UTC+8).',
    partialDay: 'Native Azure daily buckets begin at 08:00 HKT (00:00 UTC); today is partial.',
    autoHint: 'Updates start automatically for the selected tenant, subscription or resource, every 60 seconds. Stop keeps updates paused, including after reload.',
    optIn: 'Refresh reads the dashboard and selected chart even while paused. Stop aborts active browser reads. Switching scope clears old data and preserves your running/paused preference. Nothing is collected into Fabric.',
    lastResponse: 'Last chart response', nextUpdate: 'Next automatic update', countdown: 'seconds remaining',
    refreshResult: 'Latest update', updateHistory: 'Update history (latest 8)', responseTime: 'Response time',
    initial: 'Initial read', added: 'New observations', revised: 'Revised observations', unchanged: 'Unchanged',
    gap: 'No observation', previousValue: 'Previous value', pointState: 'This update', updateFailed: 'Read failed',
    detailsHint: 'Newest buckets first. New observations include late values replacing a gap. Revisions compare the same bucket; a fresh query does not guarantee new Azure data.',
    displayTime: 'Hong Kong time · HKT (UTC+8)', billingDate: 'Billing date · UTC',
    viewWindow: 'Viewing window', hourWindow: 'Last 1 hour', dayWindow: 'Last 24 hours (1 day)',
    minutePoint: 'Every point represents 1 minute', windowTotal: 'Selected-window total',
    windowAverage: 'Mean of observed minute averages', minuteCoverage: 'Minutes with observations',
    partialWindow: 'Partial data: the summary includes observed minutes only; missing values are not zero.',
    missingPoint: 'Not reported (not zero)', timelineHint: 'Scroll horizontally to inspect each minute. Latest minutes are on the right.',
    minuteIdle: 'Sign in and load a tenant, subscription or resource to read its Monitor trend.',
    minuteRecords: 'Trend observations', bucketAge: 'Latest completed bucket age (seconds, not ingestion latency)',
    observationCount: 'Observed points', minuteSources: 'Monitor source details', dataQuery: 'Daily dashboard query time',
    billingUsage: 'Actual metered usage', billingRecords: 'Reported usage records',
    billingHint: 'Resource-matched Azure billing records, not real-time token telemetry.',
    meter: 'Billing meter', quantity: 'Meter quantity', billedTokens: 'Billed token equivalent', lineCost: 'Line cost',
    meterHint: 'Token equivalents use only explicit 1K/1M Tokens meter labels. Input, cached input and output meters stay separate. Other units are not converted. Billing may lag or include adjustments; this is not Azure Monitor token telemetry.',
    unavailableMetrics: 'Telemetry not currently available',
    availableFirst: 'Available observations are shown first. This account does not expose every token metric; metered usage is shown separately below.',
    noTokenMonitor: 'This account does not expose input/output Monitor token metrics. See actual metered billing usage below instead; missing telemetry is not zero.',
    live: 'Live Azure data', title: 'Your AI usage. Real data. Clear evidence.',
    subtitle: 'Foundry inventory, Azure Monitor usage and Cost Management billing, accessed with your Microsoft Entra permissions.',
    notice: 'LIVE DATA ONLY · No synthetic fallback. Missing telemetry stays unavailable.',
    demo: 'Demo page', overview: 'Consumption overview', sources: 'Data sources', health: 'Health & next actions',
    models: 'Model deployments', login: 'Sign in with Microsoft Entra', logout: 'Sign out of portal', retry: 'Retry',
    personalLogin: 'Sign in to personal Azure',
    personalHint: 'The personal Azure button uses the configured subscription directory. For another personal subscription, enter its Entra directory ID below. A personal Microsoft account must have access to that directory.',
    gate: 'Connect your company or personal Azure subscription',
    gateHint: 'Sign in, select an Entra directory and subscription, then choose the Foundry / Azure OpenAI account hosting your models.',
    privacy: 'Azure tokens remain on the backend. The browser receives an HttpOnly session cookie. Only your existing Azure permissions apply.',
    consent: 'Company tenants may require administrator consent. Personal Microsoft accounts must use their Azure Entra directory; this is not consumer-account-only sign-in.',
    notConfigured: 'Entra login is not configured yet. No private data is exposed.',
    checking: 'Checking sign-in…', loading: 'Reading your Azure data…', tenant: 'Entra directory', subscription: 'Subscription',
    resource: 'Foundry resource', period: 'Usage period', days: 'days', select: 'Select', directory: 'Switch directory',
    directoryHint: 'You can also enter a directory ID when it is not listed. Switching requires a new Microsoft sign-in.',
    directoryId: 'Directory ID', switch: 'Sign in to directory', available: 'Available', no_data: 'No observations',
    unsupported: 'Not supported', forbidden: 'Permission denied', throttled: 'Throttled', unavailable: 'Unavailable', not_connected: 'Not connected',
    noSubscriptions: 'No subscriptions were returned for this signed-in directory. Try another directory/account or check Azure RBAC.',
    noResources: 'No AIServices or OpenAI accounts were returned for this subscription. Select the subscription containing your active Foundry deployment.',
    tokens: 'Observed tokens', tokenHint: 'Input + output; cached input is not added twice.',
    cost: 'Actual billed cost · MTD', costHint: 'Pre-tax, resource level, native currency. Billing can lag usage.',
    score: 'AI Health Score', scoreHint: 'Insufficient app, budget and quality evidence; no fabricated 0–100 score.',
    count: 'Deployments returned', countHint: 'Inventory is not proof of traffic or token consumption.',
    trend: 'Token consumption', coverage: 'Observed days', partial: 'Today is partial. Missing observations are chart gaps, not zero usage.',
    modelHint: 'Resource/deployment inventory is not application ranking. Resource totals are not attributed to individual models.',
    noModels: 'No model deployments returned. Check the inventory source status below.',
    name: 'Deployment', model: 'Model', version: 'Version', sku: 'SKU', state: 'State',
    healthHint: 'Resource metrics cannot establish application peers, smaller-model quality, budgets or attributable savings.',
    moneyHint: 'No savings amount is calculated without workload and quality evidence. No workload or business data is changed.',
    foundation: 'The dedicated Fabric workspace stores configuration and collected observations. Continuous website-to-Fabric access still requires runtime identity authorization.',
    provider: 'Provider', operation: 'Metric / operation', scope: 'Resource scope', aggregation: 'Aggregation',
    queried: 'Queried at (not ingestion time)', observed: 'Latest observation', window: 'Time window · HKT (UTC+8)',
    observations: 'Metrics exposed by this account', export: 'Export this live resource', language: 'Switch language',
    theme: 'Switch theme', menu: 'Open navigation', error: 'Data read could not be completed', refresh: 'Refresh selected resource',
    sourceNotice: 'Each source is read independently. A denied or missing source does not become Demo data. Technical Azure source names are shown verbatim.',
    inventoryGuide: 'Resources and model deployments, not application attribution.',
    metricGuide: 'Supported input/output token and request metrics. Generic calls are not tokens.',
    costGuide: 'Resource-level actual pre-tax billing, with native currency and billing delays.',
    appGuide: 'Application attribution requires existing traces and metadata; it is not inferred from account totals.',
    owner: 'Owner tag', environment: 'Environment tag', unknown: 'Not provided', requests: 'Observed service metrics',
    input: 'Input tokens', output: 'Output tokens', calls: 'All service calls (not tokens)', errors: 'All service errors',
    success: 'All service success rate', cache: 'Cache match rate', latency: 'Mean time to last token (ms)', requestCount: 'Azure OpenAI requests'
  },
  zh: {
    tenantOverview: 'Tenant 總覽 · 所有可存取的 AI 資源', subscriptionOverview: 'Subscription 訂閱總覽',
    refreshScope: '重新讀取所選範圍', exportScope: '匯出此統計範圍的真實資料',
    allResources: '此訂閱全部 AI 資源', scopeSummary: '統計範圍',
    scopeHint: '只匯總目前登入 Tenant 下可存取的 AIServices／OpenAI 資源，不是全部 Azure 服務或完整租戶帳單；已刪除或無權存取的資源可能缺失。沒有資料不代表零。',
    resourceCount: '已發現的 AI 資源', resourcesRead: '資源回應數（各來源權限另計）',
    resourceCoverage: '此來源成功讀取的資源', contributingResources: '回報資源數',
    completeScope: '已發現資源的資料完整', partialScope: '僅部分資料／已知小計',
    incompleteInventory: '部分訂閱未能取得資源清單，完整資源數仍未知。',
    inspectSubscription: '查看訂閱', inspectResource: '查看資源', sourceResource: '來源資源／訂閱',
    billingTrend: '每日計費用量趨勢', measure: '圖表量度', rawBilling: '原始計費紀錄',
    unknownUnit: '未提供單位', chartGaps: '缺失日期保留斷點；負數帳務調整不會被刪除。',
    singlePoint: '目前只有一筆觀測，以圓點顯示，尚不足以判定趨勢。',
    startUpdates: '啟動每分鐘更新', stopUpdates: '停止每分鐘更新', updating: '每分鐘更新中',
    paused: '已暫停', stale: '資料已過時：保留上次觀測', lastSuccess: '資料最後成功查詢時間',
    minuteTitle: 'Azure Monitor 每分鐘走勢', minuteMetric: '圖表指標', minuteQuery: '趨勢查詢時間',
    minuteHint: '原生 Monitor 指標。缺失時段保留斷點，真實零值仍顯示；通用服務呼叫不是 Tokens。',
    granularity: '圖表維度', minuteGrain: '1 分鐘', hourGrain: '1 小時', dayGrain: '1 天',
    completedWindow: '僅包含已結束的時段；以香港時間（UTC+8）顯示。',
    partialDay: 'Azure 原生日界為香港時間 08:00（UTC 00:00）；今日尚未結束。',
    autoHint: 'Tenant、Subscription 或單一資源均自動每 60 秒更新；按「停止」後保持暫停，重新載入亦然。',
    optIn: '暫停時仍可手動重新讀取儀表板及所選圖表。停止會中止瀏覽器進行中的讀取；切換範圍會清除舊資料，保留啟動／暫停選擇，不會採集至 Fabric。',
    lastResponse: '最近收到圖表回應', nextUpdate: '下次自動更新', countdown: '秒後更新',
    refreshResult: '本次更新', updateHistory: '更新紀錄（最近 8 次）', responseTime: '回應耗時',
    initial: '首次讀取', added: '新增觀測', revised: '修訂觀測', unchanged: '沒有變更',
    gap: '沒有觀測', previousValue: '上次數值', pointState: '本次變化', updateFailed: '讀取失敗',
    detailsHint: '最新時段列在最上方；缺失補回的數值亦計入新增觀測。修訂只比較同一時段；查詢成功不代表 Azure 已有新數據。',
    displayTime: '香港時間 · HKT（UTC+8）', billingDate: '計費日期 · UTC',
    viewWindow: '查看時段', hourWindow: '最近 1 小時', dayWindow: '最近 24 小時（1 天）',
    minutePoint: '每個點固定代表 1 分鐘', windowTotal: '所選時段合計',
    windowAverage: '已觀測分鐘平均值的平均', minuteCoverage: '有觀測的分鐘',
    partialWindow: '資料未完整：匯總只包含已觀測分鐘；缺失不代表零。',
    missingPoint: '未回報（不是零）', timelineHint: '可橫向捲動逐分鐘查看；最新分鐘在右側。',
    minuteIdle: '登入並載入 Tenant、Subscription 或資源後讀取 Monitor 趨勢。',
    minuteRecords: '趨勢觀測紀錄', bucketAge: '最新完整時段結束後的秒數（並非匯入延遲）',
    observationCount: '有資料的觀測點', minuteSources: 'Monitor 來源詳情', dataQuery: '每日儀表板查詢時間',
    billingUsage: '實際計費用量', billingRecords: '已回報用量紀錄',
    billingHint: '按完整資源 ID 配對的 Azure 計費紀錄，並非即時 Token 遙測。',
    meter: '計費項目', quantity: '計費單位數量', billedTokens: '計費 Token 換算', lineCost: '該筆費用',
    meterHint: '只按計費名稱明確標示的 1K／1M Tokens 換算；Input、Cached Input、Output 分開展示，其他單位不換算。帳務可能延遲或調整，不能當成 Azure Monitor 即時 Token。',
    unavailableMetrics: '目前未提供的遙測',
    availableFirst: '優先展示已取得的觀測值。此資源未提供所有 Token 指標；下方另列實際計費用量。',
    noTokenMonitor: '此資源未提供 Input／Output 的 Monitor Token 指標；請參閱下方真實計費用量，缺失遙測不代表零用量。',
    live: 'Azure 真實數據', title: '真實 AI 用量，每一項都有依據。',
    subtitle: '以你的 Microsoft Entra 權限讀取 Foundry 資源、Azure Monitor 用量及 Cost Management 帳單。',
    notice: '僅顯示真實資料 · 不以 Demo 補數；缺失遙測保持不可用。',
    demo: 'Demo 示範頁', overview: '用量概覽', sources: '資料來源', health: '健康狀態與下一步',
    models: '模型部署', login: '使用 Microsoft Entra 登入', logout: '登出平台', retry: '重試',
    personalLogin: '個人 Azure 帳戶登入',
    personalHint: '個人 Azure 入口會使用已配置的訂閱租戶。其他個人訂閱請在下方輸入其 Entra 租戶 ID；個人 Microsoft 帳戶必須已有該租戶的存取權。',
    gate: '連接公司或個人的 Azure 訂閱',
    gateHint: '登入後選擇 Entra 租戶及訂閱，再選擇實際承載模型的 Foundry／Azure OpenAI 資源。',
    privacy: 'Azure Token 只留在後端；瀏覽器僅取得 HttpOnly Session Cookie。只使用你原有的 Azure 存取權限。',
    consent: '公司租戶可能需要管理員同意。個人 Microsoft 帳戶須使用其 Azure Entra 租戶登入，不是僅支援消費者帳戶的登入。',
    notConfigured: 'Entra 登入尚未配置；不會公開私人資料。',
    checking: '正在檢查登入…', loading: '正在讀取 Azure 真實數據…', tenant: 'Entra 租戶', subscription: '訂閱',
    resource: 'Foundry 資源', period: '用量期間', days: '天', select: '選擇', directory: '切換租戶',
    directoryHint: '若清單未列出租戶，可輸入租戶 ID；切換後需要重新向 Microsoft 登入。',
    directoryId: '租戶 ID', switch: '登入指定租戶', available: '已取得', no_data: '沒有觀測資料',
    unsupported: '不支援', forbidden: '沒有讀取權限', throttled: '受到限流', unavailable: '不可用', not_connected: '尚未連接',
    noSubscriptions: '此登入租戶未返回訂閱；請切換租戶／帳戶，或檢查 Azure RBAC。',
    noResources: '此訂閱未返回 AIServices 或 OpenAI 資源；請選擇包含活躍 Foundry 部署的訂閱。',
    tokens: '已觀測 Tokens', tokenHint: 'Input + Output；Cached Input 不會重複相加。',
    cost: '實際帳單成本 · 本月', costHint: '稅前、資源層級、帳單原幣；帳單可能延遲。',
    score: 'AI 健康評分', scoreHint: '缺少應用、預算及品質依據，不編造 0–100 分。',
    count: '返回的模型部署', countHint: '有部署不代表有流量或 Token 消耗。',
    trend: 'Token 消耗趨勢', coverage: '有觀測的天數', partial: '今日尚未結束；缺失觀測顯示斷點，不當作零用量。',
    modelHint: '資源／模型部署清單不是應用排行榜；資源總量不會擅自分配至模型。',
    noModels: '未返回模型部署；請檢查下方資源清單的來源狀態。',
    name: '部署名稱', model: '模型', version: '版本', sku: 'SKU', state: '狀態',
    healthHint: '資源指標不足以判定應用同儕、較小模型品質、預算或可歸因的節省。',
    moneyHint: '缺少工作負載及品質依據時，不估算節省金額；不修改工作負載或業務資料。',
    foundation: '專屬 Fabric workspace 已儲存設定及已採集觀測值；網站持續讀寫仍待服務身分授權。',
    provider: '提供者', operation: '指標／API 操作', scope: '資源範圍', aggregation: '聚合方式',
    queried: '查詢時間（不是資料匯入時間）', observed: '最新觀測時間', window: '統計期間 · HKT（UTC+8）',
    observations: '此帳戶實際提供的指標', export: '匯出此資源的真實資料', language: '切換語言',
    theme: '切換主題', menu: '開啟導覽', error: '無法完成資料讀取', refresh: '重新讀取選定資源',
    sourceNotice: '每個來源獨立讀取；權限不足或缺失不會變成 Demo。Azure 技術來源名稱保留原文。',
    inventoryGuide: '資源及模型部署清單，不是應用歸屬。',
    metricGuide: '資源支援的 Input／Output Token 及請求指標；通用呼叫不是 Tokens。',
    costGuide: '資源層級的實際稅前帳單，保留原幣並說明帳單延遲。',
    appGuide: '應用歸屬需要現有遙測及元數據，不從帳戶總量推測。',
    owner: 'Owner 標籤', environment: 'Environment 標籤', unknown: '未提供', requests: '已觀測的服務指標',
    input: 'Input Tokens', output: 'Output Tokens', calls: '所有服務呼叫（不是 Tokens）', errors: '所有服務錯誤',
    success: '所有服務成功率', cache: '快取命中率', latency: '平均末 Token 延遲（ms）', requestCount: 'Azure OpenAI 請求'
  }
};
async function api<T>(path: string, options?: RequestInit): Promise<T> {
  return portalRequest<T>(`api/azure/${path}`, options);
}
const number = (value: number | null | undefined) => value == null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
const chartNumber = (value: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 9 }).format(value);
type Labels = typeof text.en;
const updatesPreference = 'ai-portal-live-updates';
const hongKongFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const hongKongTime = (value: string | null | undefined, seconds = true) => {
  if (!value) return '—';
  const formatted = hongKongFormatter.format(new Date(value));
  return `${seconds ? formatted : formatted.slice(0, 16)} HKT`;
};
function observationChanges(previous: Source | undefined, incoming: Source): PointChange[] {
  const prior = new Map(previous?.samples?.map(point => [point.time, point]));
  return (incoming.samples || []).map(point => {
    const before = prior.get(point.time)?.value ?? null;
    const kind: PointChangeKind = !previous ? point.value === null ? 'gap' : 'initial'
      : !prior.has(point.time) || before === null ? point.value === null ? 'gap' : 'added'
      : before !== point.value || prior.get(point.time)?.reportingResources !== point.reportingResources ? 'revised' : 'unchanged';
    return { ...point, before, kind };
  });
}

function NextUpdate({ at, t }: { at: number | null; t: Labels }) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (at === null) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? <>{t.paused}</> : <>
    <time dateTime={new Date(at).toISOString()}>{hongKongTime(new Date(at).toISOString())}</time>
    <small>{Math.max(0, Math.ceil((at - clock) / 1000))} {t.countdown}</small>
  </>;
}

function TrendChart({ points, label, t, hongKong = false, minuteTimeline = false }: {
  points: { date: string; value: number | null; note?: string }[]; label: string; t: Labels; hongKong?: boolean; minuteTimeline?: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  useEffect(() => {
    if (minuteTimeline && viewport.current && followLatest.current) viewport.current.scrollLeft = viewport.current.scrollWidth;
  }, [points, minuteTimeline]);
  const values = points.flatMap(point => point.value === null ? [] : [point.value]);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values) || (minimum === 0 ? 1 : 0);
  const range = maximum - minimum || 1;
  const width = minuteTimeline ? Math.max(800, (points.length - 1) * 8 + 140) : 800;
  const x = (i: number) => 64 + i / Math.max(points.length - 1, 1) * (width - 140);
  const y = (value: number) => 184 - (value - minimum) / range * 144;
  let path = '', connected = false;
  points.forEach((point, i) => {
    if (point.value === null) connected = false;
    else { path += `${connected ? 'L' : 'M'}${x(i)},${y(point.value)} `; connected = true; }
  });
  return <div className="evidence-chart">
    <p className="chart-summary">{label} · {t.observationCount}: {values.length}/{points.length}</p>
    {minuteTimeline && <p className="chart-summary">{t.minutePoint} · {number(points.length)}<br />{t.timelineHint}
      {values.length < points.length && <><br /><span className="missing-point-key" aria-hidden="true" /> {t.missingPoint}</>}</p>}
    {!values.length && !minuteTimeline ? <p className="live-empty">{t.no_data}</p> : <>
      <div className={minuteTimeline ? 'minute-chart-viewport' : undefined} ref={viewport}
        onScroll={event => {
          const element = event.currentTarget;
          followLatest.current = element.scrollWidth - element.clientWidth - element.scrollLeft < 24;
        }}>
      <svg viewBox={`0 0 ${width} ${minuteTimeline ? 264 : 232}`} role="img" aria-label={label}
        style={minuteTimeline ? { minWidth: `${width}px` } : undefined}>
        <title>{label} · {t.observationCount}: {values.length}/{points.length}</title>
        <line x1="64" x2="64" y1="40" y2="184" className="chart-axis" />
        <line x1="64" x2={width - 76} y1={y(0)} y2={y(0)} className="chart-zero" />
        {values.length > 0 && <text x="64" y="24" className="chart-text">{chartNumber(maximum)}</text>}
        {minimum < 0 && <text x="64" y="204" className="chart-text">{chartNumber(minimum)}</text>}
        <path d={path} className="trend-line" />
        {minuteTimeline && values.length < points.length && <line x1="64" x2={width - 76} y1="214" y2="214" className="chart-missing-line" />}
        {points.map((point, i) => point.value === null ? minuteTimeline
          ? <circle key={point.date} data-time={point.date} cx={x(i)} cy="214" r="2.5" className="trend-gap">
            <title>{hongKongTime(point.date)}: {t.missingPoint}{point.note ? ` · ${point.note}` : ''}</title></circle> : null
          : <circle key={point.date} data-time={point.date} cx={x(i)} cy={y(point.value)}
            r={minuteTimeline ? 2.5 : values.length === 1 ? 5 : 3} className="trend-dot">
            <title>{hongKong ? hongKongTime(point.date) : point.date}: {chartNumber(point.value)} · {label}{point.note ? ` · ${point.note}` : ''}</title></circle>)}
        {minuteTimeline ? points.map((point, i) => i === 0 || i === points.length - 1 || i % (points.length > 60 ? 60 : 15) === 0
          ? <text key={point.date} x={x(i)} y="252" textAnchor={i === points.length - 1 ? 'end' : 'start'} className="chart-text">
            {hongKongTime(point.date, false).slice(points.length > 60 ? 5 : 11)}</text> : null) : <>
          <text x="64" y="224" className="chart-text">{hongKong ? hongKongTime(points[0]?.date, false) : points[0]?.date}</text>
          <text x="724" y="224" textAnchor="end" className="chart-text">{hongKong ? hongKongTime(points.at(-1)?.date, false) : points.at(-1)?.date}</text>
        </>}
      </svg>
      </div>
      {!values.length && <p className="chart-summary">{t.no_data} · {t.missingPoint}</p>}
      {values.length === 1 && <p className="chart-single-point">{t.singlePoint}</p>}
    </>}
  </div>;
}

function BillingTrend({ rows, period, t }: { rows: BillingRow[]; period: Period; t: Labels }) {
  const groups = useMemo(() => billingSeries(rows, period), [rows, period]);
  const [selected, setSelected] = useState('');
  const [measure, setMeasure] = useState<'tokenQuantity' | 'quantity' | 'cost'>('tokenQuantity');
  const group = groups.find(item => item.id === selected) || groups[0];
  if (!group) return null;
  const actualMeasure = measure === 'tokenQuantity' && !group.hasTokens ? 'quantity' : measure;
  const label = actualMeasure === 'cost' ? `${t.lineCost} · ${group.currency}` : actualMeasure === 'quantity'
    ? `${t.quantity} · ${group.unit || t.unknownUnit}` : t.billedTokens;
  return <div className="billing-chart">
    <h3>{t.billingTrend}</h3>
    <div className="trend-selectors">
      <label>{t.meter}<select aria-label={t.meter} value={group.id} onChange={event => setSelected(event.target.value)}>
        {groups.map(item => <option key={item.id} value={item.id}>{item.meter} · {item.unit || t.unknownUnit} · {item.currency}</option>)}
      </select></label>
      <label>{t.measure}<select aria-label={t.measure} value={actualMeasure}
        onChange={event => setMeasure(event.target.value as typeof measure)}>
        <option value="tokenQuantity" disabled={!group.hasTokens}>{t.billedTokens}</option>
        <option value="quantity">{t.quantity}</option><option value="cost">{t.lineCost} · {group.currency}</option>
      </select></label>
    </div>
    <TrendChart points={group.points.map(point => ({ date: point.date, value: point[actualMeasure] }))} label={label} t={t} />
    <p className="chart-summary">{t.chartGaps}</p>
  </div>;
}

function retainSourceObservations(previous: Source[] | undefined, incoming: Source[]) {
  return incoming.map(source => {
    const prior = previous?.find(item => item.id === source.id);
    if (!['forbidden', 'throttled', 'unavailable'].includes(source.status) || !prior
      || (prior.status !== 'available' && !prior.stale) || prior.scope !== source.scope
      || prior.membership !== source.membership || source.code === 'incompatible_units'
      || prior.period.interval !== source.period.interval
      || ('minutes' in source.period && (!('minutes' in prior.period) || source.period.minutes !== prior.period.minutes))
      || ('days' in source.period && source.period.from !== prior.period.from)) return source;
    return { ...source, stale: true, lastSuccessfulQueryAt: prior.lastSuccessfulQueryAt || prior.queriedAt,
      value: prior.value, daily: prior.daily, samples: prior.samples, rows: prior.rows, amounts: prior.amounts,
      period: prior.period, observedMinutes: prior.observedMinutes, observedPoints: prior.observedPoints, latestObservation: prior.latestObservation };
  });
}

function SourceCoverage({ source, t }: { source: Source | undefined; t: Labels }) {
  return source?.coverage ? <p className={`chart-summary ${source.coverage.complete ? '' : 'partial-coverage'}`}>
    {t.resourceCoverage}: {source.coverage.readableResources}/{source.coverage.expectedResources} · {source.coverage.complete ? t.completeScope : t.partialScope}
    {!source.coverage.inventoryComplete && <><br />{t.incompleteInventory}</>}
  </p> : null;
}

export function DemoMinuteTrend({ language, changeSource }: { language: Language; changeSource: (source: DataSource) => void }) {
  const t = text[language];
  const [viewWindow, setViewWindow] = useState<ChartWindow>('1h');
  const [end, setEnd] = useState(() => Math.floor(Date.now() / 60000) * 60000);
  const [running, setRunning] = useState(() => localStorage.getItem('ai-portal-demo-updates') !== 'paused');
  const [nextUpdateAt, setNextUpdateAt] = useState<number | null>(null);
  useEffect(() => {
    if (!running) { setNextUpdateAt(null); return; }
    setNextUpdateAt(Date.now() + 60000);
    const timer = setInterval(() => { setEnd(Math.floor(Date.now() / 60000) * 60000); setNextUpdateAt(Date.now() + 60000); }, 60000);
    return () => clearInterval(timer);
  }, [running]);
  const points = useMemo(() => Array.from({ length: windowMinutes[viewWindow] }, (_, index) => {
    const minute = end / 60000 - windowMinutes[viewWindow] + index;
    return { date: new Date(minute * 60000).toISOString(), value: Math.round(18000 + 4200 * Math.sin(minute / 8) + 170 * (minute % 17)) };
  }), [end, viewWindow]);
  const disclosure = language === 'zh' ? '合成分鐘示例；不查詢 Azure，也不改變上方 Demo KPI。切換 Live 才會讀取真實資料。' : 'Synthetic minute samples. Demo does not query Azure or change the KPI values above. Switch to Live for actual observations.';
  return <section className="panel minute-panel demo-minute-panel" id="minute-trend" aria-labelledby="minute-title">
    <div className="panel-heading minute-heading"><div><h2 id="minute-title">{t.minuteTitle}</h2><p className="demo-minute-notice">{disclosure}</p></div>
      <label className="minute-window-control">{t.viewWindow}<select aria-label={t.viewWindow} value={viewWindow} onChange={event => setViewWindow(event.target.value === '24h' ? '24h' : '1h')}><option value="1h">{t.hourWindow}</option><option value="24h">{t.dayWindow}</option></select></label>
    </div>
    <div className="minute-controls">
      <button className={`connect-button refresh-toggle ${running ? 'is-running' : ''}`} aria-pressed={running} onClick={() => { localStorage.setItem('ai-portal-demo-updates', running ? 'paused' : 'running'); setRunning(!running); }}>{running ? t.stopUpdates : t.startUpdates}</button>
      <button className="text-button" onClick={() => setEnd(Math.floor(Date.now() / 60000) * 60000)}>{t.refresh}</button>
      <span role="status">{running ? t.updating : t.paused} · Demo</span>
      <button className="text-button" onClick={() => changeSource('live')}>{language === 'zh' ? '查看真實 Azure 分鐘資料' : 'View actual Azure minute data'}<ArrowRight size={15} /></button>
    </div>
    <dl className="minute-update-summary"><div><dt>{t.minuteQuery}</dt><dd>{hongKongTime(new Date(end).toISOString())}</dd></div>
      <div className="minute-next-update"><dt>{t.nextUpdate}</dt><dd><NextUpdate at={running ? nextUpdateAt : null} t={t} /></dd></div>
      <div><dt>{t.minuteCoverage}</dt><dd>{points.length} / {points.length} · Demo</dd></div>
    </dl>
    <div id="minute-observations"><div className="minute-window-summary"><div><span>{t.windowTotal} · Demo</span><strong>{number(points.reduce((total, point) => total + point.value, 0))} <small>Tokens</small></strong></div><div><span>{t.minutePoint}</span><strong>{points.length}</strong><span>PT1M · HKT</span></div></div>
      <TrendChart points={points} label="Demo · Tokens · PT1M" t={t} hongKong minuteTimeline />
      <details className="minute-records"><summary>{t.minuteRecords} · Demo · HKT</summary><div className="table-scroll minute-record-table"><table><thead><tr><th>{t.window}</th><th>Demo · Tokens</th></tr></thead><tbody>{points.slice().reverse().map(point => <tr key={point.date}><td><time dateTime={point.date}>{hongKongTime(point.date)}</time></td><td className="numeric">{number(point.value)}</td></tr>)}</tbody></table></div></details>
    </div>
  </section>;
}

export function LiveApp({ changeSource }: { changeSource: (source: DataSource) => void }) {
  const workspace = useWorkspace();
  const { language, section, navigate } = workspace;
  const u = copy(language);
  const [config, setConfig] = useState<Config | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [scopeReady, setScopeReady] = useState(false);
  const [resources, setResources] = useState<Resource[]>([]);
  const [subscription, setSubscription] = useState('');
  const [resource, setResource] = useState('');
  const [directory, setDirectory] = useState('');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<LiveDashboard | null>(null);
  const [minuteData, setMinuteData] = useState<MinuteDashboard | null>(null);
  const [minuteMetric, setMinuteMetric] = useState('');
  const [viewWindow, setViewWindow] = useState<ChartWindow>('1h');
  const windowRef = useRef<ChartWindow>('1h');
  const automaticUpdates = useRef(localStorage.getItem(updatesPreference) !== 'paused');
  const [polling, setPolling] = useState(false);
  const [nextUpdateAt, setNextUpdateAt] = useState<number | null>(null);
  const [refreshHistory, setRefreshHistory] = useState<RefreshRecord[]>([]);
  const [pointChanges, setPointChanges] = useState<Record<string, PointChange[]>>({});
  const [minuteBusy, setMinuteBusy] = useState(false);
  const [minuteError, setMinuteError] = useState('');
  const [dataStale, setDataStale] = useState(false);
  const [minuteStale, setMinuteStale] = useState(false);
  const updates = useRef<{ start: () => void; stop: () => void; refresh: () => void; changeWindow: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const [inventoryBusy, setInventoryBusy] = useState(false);
  const [error, setError] = useState(() => new URLSearchParams(window.location.search).get('loginError') || '');
  const [tenantError, setTenantError] = useState('');
  const [subscriptionError, setSubscriptionError] = useState('');
  const [sessionReload, setSessionReload] = useState(0);
  const t = text[language];
  const resetUpdates = () => {
    updates.current?.stop();
    setData(null); setMinuteData(null); setMinuteError(''); setMinuteMetric('');
    setRefreshHistory([]); setPointChanges({});
    setDataStale(false); setMinuteStale(false);
  };
  useEffect(() => { setAnswer(null); }, [subscription, resource, days, language]);
  useEffect(() => {
    const controller = new AbortController();
    portalRequest<Config>('api/config', { signal: controller.signal }).then(setConfig)
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api<Session>('session', { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setSession(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [sessionReload]);
  useEffect(() => {
    setScopeReady(false);
    if (!session?.authenticated) return;
    const controller = new AbortController(), options = { signal: controller.signal };
    setTenantError(''); setSubscriptionError(''); setInventoryBusy(true);
    api<{ value: Tenant[] }>('tenants', options).then(r => { if (!controller.signal.aborted) setTenants(r.value); })
      .catch(e => { if (!controller.signal.aborted) setTenantError(e.message); });
    api<{ value: Subscription[] }>('subscriptions', options).then(r => {
      if (controller.signal.aborted) return;
      if (!session.identity || r.value.some(item => !item.tenantId)) throw new Error('Azure subscription inventory did not identify its tenant.');
      setSubscriptions(r.value.filter(item => item.tenantId?.toLowerCase() === session.identity?.tenantId.toLowerCase()));
      setSubscription(''); setScopeReady(true); setInventoryBusy(false);
    }).catch(e => { if (!controller.signal.aborted) { setSubscriptionError(e.message); setInventoryBusy(false); } });
    return () => controller.abort();
  }, [session]);
  useEffect(() => {
    setResources([]); setResource(''); setData(null);
    if (!subscription || !session?.authenticated) return;
    const controller = new AbortController();
    setError(''); setInventoryBusy(true);
    api<{ value: Resource[] }>(`resources?${new URLSearchParams({ subscription })}`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) { setResources(r.value); setInventoryBusy(false); } })
      .catch(e => { if (!controller.signal.aborted) { setError(e.message); setInventoryBusy(false); } });
    return () => controller.abort();
  }, [subscription, session]);
  useEffect(() => {
    setData(null); setMinuteData(null); setMinuteMetric(''); setMinuteError('');
    setRefreshHistory([]); setPointChanges({}); setNextUpdateAt(null);
    setPolling(false); setDataStale(false); setMinuteStale(false); setMinuteBusy(false);
    if (!scopeReady || !session?.authenticated) { setBusy(false); return; }
    let active = true, enabled = false, running = false, generation = 0;
    let previousTrend: MinuteDashboard | null = null, dashboardLoaded = false;
    let controller: AbortController | null = null, timer: ReturnType<typeof setInterval> | undefined;
    const cancel = () => { generation++; controller?.abort(); controller = null; running = false; };
    const stop = () => {
      enabled = false; clearInterval(timer); timer = undefined; cancel();
      setPolling(false); setNextUpdateAt(null); setBusy(false); setMinuteBusy(false);
    };
    const run = async (includeMinute: boolean, replace = false, includeDashboard = true) => {
      if (!active || (running && !replace)) return;
      if (replace) cancel();
      const requestedGrain: Grain = 'PT1M';
      const requestedWindow = windowRef.current;
      const currentGeneration = ++generation;
      const requestController = new AbortController();
      const startedAt = performance.now();
      controller = requestController; running = true;
      const current = () => active && generation === currentGeneration && !requestController.signal.aborted;
      setBusy(true); if (includeDashboard) setError('');
      if (includeMinute) { setMinuteBusy(true); setMinuteError(''); }
      const failed = (e: Error & { status?: number }, minute: boolean) => {
        if (!current()) return;
        if (e.status === 401) {
          stop(); setData(null); setMinuteData(null); setMinuteError('');
          previousTrend = null; setRefreshHistory([]); setPointChanges({});
          setSubscription(''); setResource(''); setResources([]); setSubscriptions([]); setTenants([]);
          setSession(previous => previous ? { ...previous, authenticated: false, identity: null, expiresAt: null } : previous);
          setError(e.message);
        } else if (minute) {
          setMinuteError(e.message); setMinuteStale(true); setPointChanges({});
          setRefreshHistory(history => [{ receivedAt: new Date().toISOString(), interval: requestedGrain,
            durationMs: Math.round(performance.now() - startedAt), error: e.message, metrics: {} }, ...history].slice(0, 8));
        }
        else { setError(e.message); setDataStale(true); }
      };
      const verifyScope = (result: LiveDashboard | MinuteDashboard) => {
        const scope = result.scope;
        const expectedScope = subscription ? `/subscriptions/${subscription}` : `/tenants/${session.identity?.tenantId}`;
        const matches = resource ? !scope && result.resource?.id.toLowerCase() === resource.toLowerCase()
          : scope?.level === (subscription ? 'subscription' : 'tenant')
            && scope.id.toLowerCase() === expectedScope.toLowerCase()
            && scope.tenantId === session.identity?.tenantId
            && (scope.subscriptionId || '').toLowerCase() === subscription.toLowerCase();
        if (!matches || result.tenantId !== session.identity?.tenantId) {
          throw new Error('Azure returned data for a different scope.');
        }
        if (result.sources.some(source => source.code === 'azure_401')) {
          throw Object.assign(new Error('Azure access expired. Sign in again.'), { status: 401 });
        }
      };
      const filters = { days: String(days), ...(subscription ? { subscription } : {}) };
      const dashboardPath = resource ? `dashboard?${new URLSearchParams({ ...filters, resource })}`
        : `aggregate?${new URLSearchParams(filters)}`;
      const trendPath = resource ? `trend?${new URLSearchParams({ ...filters, resource, interval: requestedGrain, window: requestedWindow })}`
        : `aggregate-trend?${new URLSearchParams({ ...filters, window: requestedWindow })}`;
      const dashboardRead = includeDashboard ? api<LiveDashboard>(dashboardPath,
        { signal: requestController.signal }).then(result => {
        if (!current()) return;
        verifyScope(result);
        setData(previous => ({ ...result, sources: retainSourceObservations(previous?.sources, result.sources) }));
        dashboardLoaded = true; setDataStale(false);
      }).catch(e => failed(e, false)) : Promise.resolve();
      const minuteRead = includeMinute ? api<MinuteDashboard>(trendPath,
        { signal: requestController.signal }).then(result => {
        if (!current()) return;
        verifyScope(result);
        if (result.period.interval !== requestedGrain) throw new Error('Azure returned a different chart granularity.');
        if (result.period.minutes !== windowMinutes[requestedWindow]) throw new Error('Azure returned a different chart viewing window.');
        const changes: Record<string, PointChange[]> = {};
        const metrics: Record<string, RefreshMetric> = {};
        for (const source of result.sources.filter(item => item.metricName)) {
          const previous = previousTrend?.sources.find(item => item.id === source.id && item.membership === source.membership);
          const readable = source.status === 'available' || source.status === 'no_data';
          if (readable) changes[source.id] = observationChanges(previous, source);
          metrics[source.id] = { status: source.status, initial: !previous,
            observed: (source.samples || []).filter(point => point.value !== null).length,
            total: source.samples?.length || 0,
            added: changes[source.id]?.filter(point => point.kind === 'added').length || 0,
            revised: changes[source.id]?.filter(point => point.kind === 'revised').length || 0 };
        }
        previousTrend = { ...result, sources: retainSourceObservations(previousTrend?.sources, result.sources) };
        setMinuteData(previousTrend); setPointChanges(changes);
        setRefreshHistory(history => [{ receivedAt: new Date().toISOString(), queriedAt: result.queriedAt,
          interval: requestedGrain, durationMs: Math.round(performance.now() - startedAt), metrics }, ...history].slice(0, 8));
        setMinuteStale(false);
      }).catch(e => failed(e, true)) : Promise.resolve();
      await Promise.all([dashboardRead, minuteRead]);
      if (current()) { running = false; controller = null; setBusy(false); setMinuteBusy(false); }
    };
    const controls = {
      start: () => {
        if (!active || enabled) return;
        enabled = true; setPolling(true);
        setNextUpdateAt(Date.now() + 60000);
        timer = setInterval(() => {
          if (enabled) { setNextUpdateAt(Date.now() + 60000); void run(true); }
        }, 60000);
        void run(true, true);
      },
      stop,
      refresh: () => { void run(true); },
      changeWindow: () => {
        previousTrend = null; setRefreshHistory([]); setPointChanges({});
        setMinuteData(null); setMinuteMetric(''); setMinuteError(''); setMinuteStale(false);
        void run(true, true, !dashboardLoaded);
      }
    };
    updates.current = controls;
    const pageExit = () => { stop(); setData(null); setMinuteData(null); setRefreshHistory([]); setPointChanges({}); };
    window.addEventListener('pagehide', pageExit);
    if (automaticUpdates.current) controls.start();
    else void run(true);
    return () => {
      active = false; enabled = false; clearInterval(timer); cancel();
      window.removeEventListener('pagehide', pageExit);
      if (updates.current === controls) updates.current = null;
    };
  }, [resource, subscription, days, session, scopeReady]);
  const login = (tenant?: string) => {
    resetUpdates();
    const url = new URL('api/azure/login', portalBase);
    if (tenant) url.searchParams.set('tenant', tenant);
    window.location.assign(url);
  };
  const logout = async () => {
    resetUpdates();
    try {
      await api('logout', { method: 'POST' });
      setSession(previous => ({ configured: previous?.configured || false, personalTenantId: previous?.personalTenantId || null, authenticated: false, expiresAt: null, identity: null }));
      setData(null); setSubscription(''); setResources([]); setResource(''); setTenants([]); setSubscriptions([]); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Sign-out failed.'); }
  };
  const exportData = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `ai-usage-live-${data.resource?.name || data.scope?.level}.json`; link.click(); URL.revokeObjectURL(url);
  };
  const metricLabel = (source: Source) => ({
    input: t.input, output: t.output, requests: t.requestCount, calls: t.calls, errors: t.errors,
    success: t.success, cache: t.cache, latency: t.latency
  }[source.id] || source.label || source.id);
  const cost = data?.sources.find(s => s.id === 'cost');
  const inventory = data?.sources.find(s => s.id === 'inventory');
  const billingUsage = data?.sources.find(s => s.id === 'billingUsage');
  const hasObservations = (source: Source) => Boolean(source.samples?.some(point => point.value !== null));
  const metricRank = (source: Source) => hasObservations(source) ? source.stale ? 2 : source.coverage?.complete ? 4 : 3 : source.status === 'no_data' ? 1 : 0;
  const minuteMetrics = (minuteData?.sources.filter(source => source.metricName && source.status !== 'unsupported') || [])
    .sort((a, b) => metricRank(b) - metricRank(a));
  const minuteSource = minuteMetrics.find(source => source.id === minuteMetric) || minuteMetrics[0];
  const minutePoints = useMemo(() => {
    if (!minuteSource || !minuteData) return [];
    if (minuteSource.samples?.length) return minuteSource.samples.map(point => ({ date: point.time, value: point.value, reportingResources: point.reportingResources }));
    return Array.from({ length: windowMinutes[viewWindow] }, (_, i) => ({
      date: new Date(Date.parse(minuteSource.period.from) + i * 60000).toISOString(), value: null, reportingResources: undefined
    }));
  }, [minuteSource, minuteData, viewWindow]);
  const observedMinutes = minutePoints.filter(point => point.value !== null).length;
  const latestRefresh = refreshHistory[0];
  const latestMetric = minuteSource && latestRefresh?.metrics[minuteSource.id];
  const changes = new Map((minuteSource ? pointChanges[minuteSource.id] : [])?.map(point => [point.time, point]));
  const formattedCost = cost?.amounts?.length ? cost.amounts.map(a => `${a.currency} ${number(a.amount)}`).join(' / ') : '—';
  const listedResources = data?.scope?.resources || (data?.resource ? [{ ...data.resource, subscriptionId: subscription, status: 'available' as const }] : []);
  const resourceTable = (limit?: number) => <div className="table-scroll"><table><thead><tr><th>{t.resource}</th><th>{u.tokens}</th><th>{t.cost}</th><th>{t.state}</th><th>{t.inspectResource}</th></tr></thead><tbody>{listedResources.slice(0, limit).map(item => <tr key={item.id}><td>{item.name}<small className="scope-id">{item.location}</small></td><td>—</td><td>—</td><td>{t[item.status]}</td><td><button className="text-button" onClick={() => {
    resetUpdates();
    if (item.subscriptionId !== subscription) { setSubscription(item.subscriptionId); setResource(''); navigate('apps'); }
    else { setResources(previous => previous.some(current => current.id === item.id) ? previous : [...previous, { ...item, resourceGroup: 'resourceGroup' in item ? item.resourceGroup : '' }]); setResource(item.id); navigate('overview'); }
  }}>{t.inspectResource}</button></td></tr>)}</tbody></table></div>;
  const summarize = () => {
    if (!data || !question.trim()) return;
    setAnswer({ engine: 'azure-evidence-summary', answer: language === 'zh'
      ? '以下是目前 Azure 範圍的直接觀測。沒有應用歸屬及對照遙測，因此不能推斷突增原因、健康評分或可節省金額。'
      : 'These are direct observations for the current Azure scope. Without application attribution and comparison telemetry, a cause, health score or savings cannot be inferred.',
      evidence: [{ label: t.scopeSummary, value: data.resource?.name || data.scope?.id || t.unknown },
        { label: t.tokens, value: number(data.overview.observedTokens) }, { label: t.cost, value: formattedCost },
        { label: t.dataQuery, value: hongKongTime(data.queriedAt) }] });
  };
  return <><WorkspaceShell workspace={workspace} source="live" changeSource={changeSource} notice={t.notice} onExport={exportData} exportDisabled={!data || busy}
    onPortalLogout={resetUpdates} recommendationCount={data?.recommendations.length} subtitle={section === 'alerts' ? t.foundation : undefined}
    headerAction={session?.authenticated ? <button className="connect-button" aria-label={t.logout} title={t.logout} onClick={() => void logout()}><LogOut size={15} /><span>{t.logout}</span></button> : <button className="connect-button" aria-label={u.signIn} disabled={!session?.configured} onClick={() => login()}><Database size={15} /><span>{u.signIn}</span></button>}>
        {error && <div className="error-panel" role="alert"><h3>{t.error}</h3><p>{error}</p><button className="primary-button" onClick={() => { resetUpdates(); setSessionReload(v => v + 1); }}>{t.retry}</button>{session?.configured && <button className="text-button" onClick={() => login()}>{t.login}</button>}</div>}
        {!session ? <div className="loading" role="status"><LoaderCircle className="spin" />{t.checking}</div> : !session.authenticated ?
          <section className="panel live-login"><ShieldCheck size={44} /><h2>{t.gate}</h2><p>{t.gateHint}</p><p>{t.privacy}</p><p>{t.consent}</p>
            <div className="live-login-actions"><button className="primary-button" disabled={!session.configured} onClick={() => login()}>{t.login}<ArrowRight size={18} /></button>
              {session.personalTenantId && <button className="connect-button" disabled={!session.configured} onClick={() => login(session.personalTenantId || undefined)}>{t.personalLogin}<ArrowRight size={18} /></button>}
            </div>
            <p>{t.personalHint}</p>
            {!session.configured && <p role="status">{t.notConfigured}</p>}
            <details><summary>{t.directory}</summary><p>{t.directoryHint}</p><form onSubmit={e => { e.preventDefault(); login(directory); }}>
              <label>{t.directoryId}<input value={directory} onChange={e => setDirectory(e.target.value)} pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" required /></label>
              <button className="connect-button" disabled={!session.configured}>{t.switch}</button>
            </form></details>
            <section id="sources" className="live-source-guide"><h3>{t.sources}</h3>{[
              ['Azure Resource Manager / Foundry', t.inventoryGuide],
              ['Azure Monitor', t.metricGuide],
              ['Azure Cost Management', t.costGuide],
              ['Application Insights / Log Analytics / APIM', t.appGuide]
            ].map(([provider, description]) => <div key={provider}><strong>{provider}</strong><p>{description}</p></div>)}</section>
          </section> : <>
          <section className="filters-panel live-filters"><div className="filter-heading"><SlidersHorizontal size={16} /><span>{u.filtered}</span><button className="text-button" onClick={() => { resetUpdates(); setSubscription(''); setResource(''); }}>{u.reset}</button></div><div className="live-identity"><ShieldCheck size={18} /><strong>{session.identity?.name}</strong><span>{session.identity?.tenantId}</span></div>
            {tenantError && <p role="alert">{tenantError}</p>}{subscriptionError && <p role="alert">{subscriptionError}</p>}
            <div className="filters"><label><span>{t.tenant}</span><select aria-label={t.tenant} value={session.identity?.tenantId || ''} onChange={e => login(e.target.value)}>
              {!tenants.some(item => item.tenantId === session.identity?.tenantId) && <option value={session.identity?.tenantId || ''}>{session.identity?.tenantId}</option>}
              {tenants.map(item => <option key={item.tenantId} value={item.tenantId}>{item.name}</option>)}</select></label>
              <label><span>{t.subscription}</span><select aria-label={t.subscription} value={subscription} onChange={e => { resetUpdates(); setSubscription(e.target.value); setResource(''); }} disabled={inventoryBusy && !subscriptions.length}>
                <option value="">{t.tenantOverview}</option>{subscriptions.map(item => <option key={item.subscriptionId} value={item.subscriptionId}>{item.name} · {item.state}</option>)}</select></label>
              <label><span>{t.resource}</span><select aria-label={t.resource} value={resource} onChange={e => { resetUpdates(); setResource(e.target.value); }} disabled={!subscription || inventoryBusy}>
                <option value="">{subscription ? t.allResources : t.tenantOverview}</option>{resources.map(item => <option key={item.id} value={item.id}>{item.name} · {item.location}</option>)}</select></label>
              <label><span>{t.period}</span><select aria-label={t.period} value={days} onChange={e => { resetUpdates(); setDays(Number(e.target.value)); }}>{[7, 30, 60].map(d => <option key={d} value={d}>{d} {t.days}</option>)}</select></label>
              <label><span>{u.department}</span><select aria-label={u.department} disabled><option>{t.unknown}</option></select></label>
              <label><span>{u.customer}</span><select aria-label={u.customer} disabled><option>{t.unknown}</option></select></label>
            </div>
            <details><summary>{t.directory}</summary><p>{t.directoryHint}</p><form onSubmit={e => { e.preventDefault(); login(directory); }}><label>{t.directoryId}<input required value={directory} onChange={e => setDirectory(e.target.value)} pattern="[0-9a-fA-F-]{36}" /></label><button className="connect-button">{t.switch}</button></form></details>
          </section>
          {!inventoryBusy && !subscriptionError && !subscriptions.length && <div className="notice">{t.noSubscriptions}</div>}
          {!inventoryBusy && !error && subscription && !resources.length && <div className="notice">{t.noResources}</div>}
          {!resource && <p className="chart-summary">{t.scopeHint}</p>}
          {section === 'overview' && data && <OverviewLayout
            before={<section className="alert-command-bar"><span className="command-icon"><BellRing size={24} /></span><div><span className="small-label">LIVE · AZURE</span><h2>{language === 'zh' ? '真實 Azure 範圍，清晰的護欄。' : 'Your Azure scope. Your guardrails.'}</h2><p>{language === 'zh' ? '策略儲存與監控狀態在告警中心顯示；不使用 Demo 告警。' : 'Review actual policy storage and monitoring status in Alert center. No Demo alerts are used.'}</p></div><button className="primary-button" onClick={() => navigate('alerts')}>{language === 'zh' ? '探索告警中心' : 'Explore alert center'}<ArrowRight size={17} /></button></section>}
            cards={[
              { label: t.tokens, value: number(data.overview.observedTokens), hint: <span title={t.tokenHint}>{t.coverage}: {data.overview.tokenCoverageDays}/{days} · {data.overview.tokenPeriodComplete ? t.completeScope : t.partialScope}</span>, icon: Layers },
              { label: t.cost, value: formattedCost, hint: <span title={t.costHint}>{t[cost?.status || 'no_data']} · {cost?.coverage?.complete ? t.completeScope : t.partialScope}</span>, icon: ChartNoAxesCombined },
              { label: u.growth, value: '—', hint: <span title={t.moneyHint}>{u.unknown}</span>, icon: TrendingUp },
              { label: u.healthScore, value: '—', hint: <span title={t.healthHint}>{u.unknown}</span>, icon: Gauge, className: 'health-kpi', suffix: <small>/ 100</small> }
            ]}
            trend={<section className="panel trend-panel live-trend"><div className="panel-heading"><div><h2>{u.consumption}</h2><p>{data.period.from.slice(0, 10)} → {data.period.to.slice(0, 10)} · UTC</p></div><select className="range-select" aria-label="Trend period" value={days} onChange={event => { resetUpdates(); setDays(Number(event.target.value)); }}>{[7, 30, 60].map(value => <option key={value} value={value}>{u.lastDays} {value} {u.days}</option>)}</select></div><div className="trend-total"><strong>{number(data.overview.observedTokens)}</strong><span>{u.tokens}</span><span className="chart-legend"><span />{u.consumption}</span></div><ConsumptionTrend points={data.tokenTrend.map(point => ({ date: point.date.slice(0, 10), tokens: data.overview.observedTokens === null ? null : point.value }))} period={data.period} observedDays={data.overview.tokenCoverageDays} expectedDays={days} language={language} caption={t.partial} />{data.overview.observedTokens === null && <p className="live-token-notice">{t.noTokenMonitor}</p>}</section>}
            health={<section className="panel health-panel"><div className="panel-heading"><div><div className="small-label">{u.portfolio}</div><h2>{u.healthScore}</h2></div><Gauge size={22} /></div><div className="score-ring unknown"><div><strong>—</strong><span>/ 100</span></div></div><Badge status="unknown" language={language} /><HealthBars values={[]} language={language} /><p className="fine-print">{t.healthHint}</p><button className="text-button" onClick={() => navigate('health')}>{u.health}<ArrowRight size={15} /></button></section>}
            consumers={<section className="panel consumers-panel"><div className="panel-heading"><div><h2>{u.consumers}</h2><p>{t.appGuide}</p></div><button className="text-button" onClick={() => navigate('apps')}>{u.viewAll}<ArrowUpRight size={15} /></button></div>{resourceTable(5)}{!listedResources.length && <p className="empty-inline">{t.noResources}</p>}</section>}
            opportunity={<section className="panel opportunity-panel"><div className="opportunity-top"><span className="opportunity-icon"><Zap size={22} /></span><span className="small-label">{u.optimization}</span></div><h2>{u.opportunity}</h2><div className="opportunity-total">—</div><p>{t.moneyHint}</p><div className="opportunity-breakdown">{['model', 'prompt', 'cache', 'unused'].map(category => <div key={category}><span>{u[categoryKey[category as keyof typeof categoryKey]]}</span><strong>—</strong></div>)}</div><button className="primary-button" onClick={() => navigate('optimization')}>{u.viewRecommendations}<ArrowRight size={16} /></button></section>}
          />}
          {section === 'apps' && <section className="panel"><div className="panel-heading"><div><h2>{u.apps}</h2><p>{t.appGuide}</p></div><span className="model-pill">{listedResources.length} · {t.resourceCount}</span></div>{resourceTable()}</section>}
          {(section === 'overview' || section === 'apps') && data?.scope && <section className="panel scope-summary" aria-labelledby="scope-title">
            <div className="panel-heading"><div><h2 id="scope-title">{subscription ? t.subscriptionOverview : t.tenantOverview}</h2>
              <p>{t.scopeSummary}: {data.scope.id}</p></div></div>
            <div className="scope-counts">
              <div><span>{t.subscription}</span><strong>{data.scope.subscriptionCount}</strong></div>
              <div><span>{t.resourceCount}</span><strong>{data.scope.resourceCount}{!data.scope.inventoryComplete && '+'}</strong></div>
              <div><span>{t.resourcesRead}</span><strong>{data.scope.readableResources}/{data.scope.resourceCount}</strong></div>
            </div>
            {!data.scope.inventoryComplete && <p className="chart-summary partial-coverage" role="status">{t.incompleteInventory}</p>}
            <div className="table-scroll"><table><thead><tr>{[t.subscription, t.resourceCount, t.resourcesRead, t.cost, t.state, t.inspectSubscription].map(label => <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{data.scope.subscriptions.map(item => <tr key={item.subscriptionId}>
                <td>{item.name}<small className="scope-id">{item.subscriptionId}</small></td>
                <td>{item.resourceCount === null ? t.unknown : item.resourceCount}</td><td>{item.readableResources}</td>
                <td>{item.amounts.length ? item.amounts.map(amount => `${amount.currency} ${number(amount.amount)}`).join(' / ') : '—'}
                  {!item.costComplete && <small className="scope-id partial-coverage">{t.partialScope}</small>}</td>
                <td>{t[item.status]}{item.message && <small className="scope-id">{item.message}</small>}</td>
                <td><button className="text-button" disabled={subscription === item.subscriptionId} onClick={() => {
                  resetUpdates(); setSubscription(item.subscriptionId); setResource('');
                }}>{t.inspectSubscription}</button></td>
              </tr>)}</tbody></table></div>
            {subscription && <div className="table-scroll"><table><thead><tr>{[t.resource, t.state, t.inspectResource].map(label => <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{data.scope.resources.map(item => <tr key={item.id}><td>{item.name}<small className="scope-id">{item.location}</small></td>
                <td>{t[item.status]}{item.message && <small className="scope-id">{item.message}</small>}</td>
                <td><button className="text-button" onClick={() => {
                  resetUpdates(); setResources(previous => previous.some(resource => resource.id === item.id) ? previous : [...previous, item]); setResource(item.id);
                }}>{t.inspectResource} · {item.name}</button></td>
              </tr>)}</tbody></table></div>}
          </section>}
          {section === 'overview' && <section className="panel minute-panel" id="minute-trend" aria-labelledby="minute-title">
            <div className="panel-heading minute-heading"><div><h2 id="minute-title">{t.minuteTitle}</h2><p>{t.minuteHint}<br />{t.minutePoint}</p></div>
              <label className="minute-window-control">{t.viewWindow}<select aria-label={t.viewWindow} value={viewWindow}
                disabled={!scopeReady || inventoryBusy} onChange={event => {
                  const next = event.target.value as ChartWindow;
                  windowRef.current = next; setViewWindow(next); updates.current?.changeWindow();
                }}><option value="1h">{t.hourWindow}</option><option value="24h">{t.dayWindow}</option></select></label>
            </div>
            <div className="trend-selectors">
              {minuteSource && <label>{t.minuteMetric}<select aria-label={t.minuteMetric}
                value={minuteSource.id} onChange={event => setMinuteMetric(event.target.value)}>
                {minuteMetrics.map(source => <option key={source.id} value={source.id}>{metricLabel(source)} · {source.metricName}</option>)}
              </select></label>}
            </div>
            <div className="minute-controls">
              <button className={`connect-button refresh-toggle ${polling ? 'is-running' : ''}`} aria-pressed={polling} aria-controls="minute-observations"
                disabled={!scopeReady || inventoryBusy}
                onClick={() => {
                  automaticUpdates.current = !polling;
                  localStorage.setItem(updatesPreference, polling ? 'paused' : 'running');
                  if (polling) updates.current?.stop(); else updates.current?.start();
                }}>{polling ? t.stopUpdates : t.startUpdates}</button>
              <button className="text-button" disabled={!scopeReady || busy || inventoryBusy}
                onClick={() => updates.current?.refresh()}>{resource ? t.refresh : t.refreshScope}</button>
              <span role="status" className={`minute-live-status ${polling ? 'is-running' : ''}`}>{polling ? t.updating : t.paused}{minuteBusy ? ` · ${t.loading}` : ''}</span>
            </div>
            <p className="chart-summary">{t.autoHint}
              {data && (dataStale || data.sources.some(source => source.stale)) && <strong className="stale-data"> · {t.stale}</strong>}</p>
            <dl className="minute-update-summary">
              <div><dt>{t.observed} · HKT</dt><dd>{hongKongTime(minuteSource?.latestObservation)}</dd></div>
              <div><dt>{t.lastResponse}</dt><dd>{hongKongTime(latestRefresh?.receivedAt)}</dd></div>
              <div className="minute-next-update"><dt>{t.nextUpdate}</dt><dd><NextUpdate at={polling ? nextUpdateAt : null} t={t} /></dd></div>
              <div className="minute-update-result"><dt>{t.refreshResult}</dt><dd>{minuteBusy ? t.loading : latestRefresh?.error ? t.updateFailed
                : latestMetric ? <>{t[latestMetric.status]}{['available', 'no_data'].includes(latestMetric.status) && <small>{latestMetric.initial ? t.initial
                  : `${t.added}: ${latestMetric.added} · ${t.revised}: ${latestMetric.revised}`}</small>}</> : '—'}</dd></div>
            </dl>
            {minuteError && <p className="minute-error" role="alert">{t.error}: {minuteError}</p>}
            <div id="minute-observations">
              {!minuteData ? <p className="live-empty">{minuteBusy ? t.loading : minuteError ? t.error : t.minuteIdle}</p> : <>
                <p className="chart-summary">{hongKongTime(minuteSource?.period.from || minuteData.period.from)} → {hongKongTime(minuteSource?.period.to || minuteData.period.to)} · PT1M<br />
                  {minuteData.period.currentDayPartial ? t.partialDay : t.completedWindow}
                  {(minuteStale || minuteData.sources.some(source => source.stale)) && <strong className="stale-data"> · {t.stale}</strong>}</p>
                {!minuteSource ? <p className="live-empty">{t.no_data}</p> : <>
                  <p className="chart-summary"><span className={`live-status ${minuteSource.status}`}>{t[minuteSource.status]}</span> · {minuteSource.aggregation} · {minuteSource.unit || t.unknownUnit}</p>
                  {minuteSource.status !== 'available' && minuteSource.message && <p className="minute-error"
                    role={['forbidden', 'throttled', 'unavailable'].includes(minuteSource.status) ? 'alert' : undefined}>{minuteSource.message}</p>}
                  <div className="minute-window-summary">
                    <div><span>{minuteSource.aggregation === 'Average' ? t.windowAverage : t.windowTotal}</span>
                      <strong>{minuteSource.value == null ? t.no_data : chartNumber(minuteSource.value)} <small>{minuteSource.unit || t.unknownUnit}</small></strong>
                      <span>{metricLabel(minuteSource)}</span></div>
                    <div><span>{t.minuteCoverage}</span><strong>{number(observedMinutes)} / {number(minutePoints.length)}</strong><span>{t.minutePoint}</span></div>
                  </div>
                  {observedMinutes < minutePoints.length && <p className="chart-summary partial-coverage">{t.partialWindow}</p>}
                  <SourceCoverage source={minuteSource} t={t} />
                  <TrendChart points={minutePoints.map(point => ({ ...point, note: minuteSource.coverage
                    ? `${t.contributingResources}: ${point.reportingResources ?? 0}/${minuteSource.coverage.expectedResources}` : undefined }))}
                    label={`${metricLabel(minuteSource)} · ${minuteSource.unit || t.unknownUnit} · PT1M`} t={t} hongKong minuteTimeline />
                  <p className="chart-summary">{t.minuteQuery}: {hongKongTime(minuteData.queriedAt)} · {t.observed}: {hongKongTime(minuteSource.latestObservation)}
                    {minuteSource.stale && <><br /><strong className="stale-data">{t.stale} · {t.lastSuccess}: {hongKongTime(minuteSource.lastSuccessfulQueryAt)}</strong></>}
                  </p>
                  <details className="minute-records" open><summary>{t.minuteRecords} · {t.displayTime}</summary>
                    <p className="chart-summary">{t.detailsHint}</p><div className="table-scroll minute-record-table"><table>
                    <thead><tr><th>{t.window}</th><th>{metricLabel(minuteSource)} · {minuteSource.unit || t.unknownUnit}</th><th>{t.previousValue}</th><th>{t.pointState}</th>{minuteSource.coverage && <th>{t.contributingResources}</th>}</tr></thead>
                    <tbody>{minutePoints.slice().reverse().map(point => {
                      const change = changes.get(point.date);
                      return <tr key={point.date} className={change?.kind === 'added' || change?.kind === 'revised' ? 'observation-changed' : undefined}>
                        <td><time dateTime={point.date} title={`UTC: ${point.date}`}>{hongKongTime(point.date)}</time></td>
                        <td className="numeric">{point.value === null ? t.no_data : chartNumber(point.value)}</td>
                        <td className="numeric">{change?.before == null ? '—' : chartNumber(change.before)}</td>
                        <td>{minuteStale || minuteSource.stale ? t.stale : change ? t[change.kind] : point.value === null ? t.gap : t.unknown}</td>
                        {minuteSource.coverage && <td>{point.reportingResources ?? 0}/{minuteSource.coverage.expectedResources}</td>}</tr>;
                    })}</tbody>
                  </table></div></details>
                </>}
                <details className="minute-source-status"><summary>{t.minuteSources}</summary>
                  <p>{t.optIn}</p><p>{t.dataQuery}: {hongKongTime(data?.queriedAt)}<br />
                    {t.minuteQuery}: {hongKongTime(minuteData.queriedAt)}<br />{t.bucketAge}: {number(minuteSource?.observationLagSeconds)}</p>
                  {minuteData.sources.map(source =>
                  <div key={source.id}><strong>{source.metricName ? metricLabel(source) : source.provider} · {t[source.status]}</strong>
                    {source.stale && <p className="stale-data">{t.stale} · {t.lastSuccess}: {hongKongTime(source.lastSuccessfulQueryAt)}</p>}
                    <p>{source.operation}<br />{source.scope}<br />{t.queried}: {hongKongTime(source.queriedAt)}<br />
                      {t.observed}: {hongKongTime(source.latestObservation)}<br />{source.message}</p>
                    <SourceCoverage source={source} t={t} />
                    {source.issues?.map(issue => <p key={issue.resourceId}>{issue.resourceName} · {t[issue.status]}: {issue.message}</p>)}</div>)}</details>
              </>}
              {refreshHistory.length > 0 && <details className="minute-update-history" open><summary>{t.updateHistory}</summary><div className="table-scroll"><table>
                <thead><tr><th>{t.lastResponse} · HKT</th><th>{t.refreshResult}</th><th>{t.observationCount}</th><th>{t.added}</th><th>{t.revised}</th><th>{t.responseTime}</th></tr></thead>
                <tbody>{refreshHistory.map((record, index) => {
                  const metric = minuteSource && record.metrics[minuteSource.id];
                  const readable = metric && ['available', 'no_data'].includes(metric.status);
                  return <tr key={`${record.receivedAt}-${index}`}><td>{hongKongTime(record.receivedAt)}</td>
                    <td className={record.error || (metric && !readable) ? 'minute-error' : undefined}>{record.error || (metric ? t[metric.status] : t.unknown)}
                      {metric?.initial && <small> · {t.initial}</small>}</td>
                    <td>{readable ? `${metric.observed}/${metric.total}` : '—'}</td>
                    <td>{readable ? metric.added : '—'}</td><td>{readable ? metric.revised : '—'}</td><td>{record.durationMs} ms</td></tr>;
                })}</tbody>
              </table></div></details>}
            </div>
          </section>}
          {section === 'alerts' && <AlertCenter api={api} subscription={subscription} resource={resource} language={language} />}
          {(busy || inventoryBusy) && <div className="loading" role="status"><LoaderCircle className="spin" />{t.loading}</div>}
          {data && <>
            {data.resource && <div className="live-resource-meta"><strong>{data.resource.name}</strong><span>{data.resource.location} · {data.resource.kind}</span><span>{t.owner}: {data.resource.owner || t.unknown}</span><span>{t.environment}: {data.resource.environment || t.unknown}</span></div>}
            {section === 'overview' && <section className="panel billing-usage" id="billing-usage"><div className="panel-heading"><div><h2>{t.billingUsage}</h2><p>{t.billingHint}<br />{data.period.from.slice(0, 10)} → {data.period.to.slice(0, 10)} · UTC</p></div><span className={`badge ${billingUsage?.status === 'available' ? 'healthy' : 'watch'}`}>{t[billingUsage?.status || 'unavailable']}</span></div>
              <SourceCoverage source={billingUsage} t={t} />
              {billingUsage?.stale && <p className="chart-summary stale-data">{t.stale} · {t.lastSuccess}: {billingUsage.lastSuccessfulQueryAt}</p>}
              {billingUsage?.status !== 'available' && billingUsage?.message && <p className="live-empty">{billingUsage.message}</p>}
              {billingUsage?.rows?.length ? <>
                <BillingTrend rows={billingUsage.rows} period={data.period} t={t} />
                <h3 className="billing-raw-heading">{t.rawBilling}</h3>
                <div className="table-scroll"><table><thead><tr>{[t.billingDate, t.meter, t.quantity, t.billedTokens, t.lineCost, ...(data.scope ? [t.sourceResource] : [])].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{billingUsage.rows.map((row, i) => <tr key={`${row.date}-${row.meter}-${i}`}><td>{row.date}</td><td>{row.meter}</td><td className="numeric">{chartNumber(row.quantity)} <small>{row.unit || t.unknownUnit}</small></td><td className="numeric" title={row.tokenUnitSource || t.unknown}>{row.tokenQuantity === null ? t.unknown : number(row.tokenQuantity)}</td><td className="numeric">{row.currency} {new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(row.cost)}</td>{data.scope && <td title={row.resourceId}>{row.resourceName}<small className="scope-id">{row.subscriptionId}</small></td>}</tr>)}</tbody></table></div>
              </> : <p className="live-empty">{billingUsage?.message || t.no_data}</p>}
              <p className="live-empty">{t.meterHint}</p>
            </section>}
            {section === 'health' && <><section className="health-summary panel"><div><div className="eyebrow">{u.healthScore}</div><div className="large-score">—<small>/100</small></div><Badge status="unknown" language={language} /><p>{t.healthHint}</p></div><div><HealthBars values={[]} language={language} /><p className="fine-print">{t.moneyHint}</p></div></section>
              <div className="dimension-grid">{['cost', 'reliability', 'model', 'governance'].map(key => <article className="panel dimension-card" key={key}><div className="panel-heading"><h3>{u[componentKey[key as keyof typeof componentKey]]}</h3></div><div className="dimension-score">—<small>/100</small></div><p>{t.healthHint}</p></article>)}</div>
              <section className="live-metrics"><h2>{t.requests}</h2><p className="fine-print">{t.availableFirst}</p><div className="dimension-grid">{data.sources.filter(s => s.metricName && s.status === 'available').map(s =>
              <article className="panel live-metric" key={s.id}><span>{metricLabel(s)}</span><strong>{number(s.value)}{s.unit === 'Percent' && s.value != null ? '%' : ''}</strong><span className={`live-status ${s.status}`}>{t[s.status]}</span>
                <small>{s.unit || t.unknown} · {s.aggregation}</small><SourceCoverage source={s} t={t} /><a className="text-button" href={`#source-${s.id}`}>{s.metricName}</a>
              </article>)}</div><details className="unavailable-metrics"><summary>{t.unavailableMetrics} ({data.sources.filter(s => s.metricName && s.status !== 'available').length})</summary>{data.sources.filter(s => s.metricName && s.status !== 'available').map(s => <p key={s.id}><strong>{metricLabel(s)} · {t[s.status]}</strong><br />{s.message}</p>)}</details></section></>}
            {section === 'models' && <><div className="model-grid">{data.deployments.map(deployment => <article className="panel model-card" key={`${deployment.resourceId || ''}/${deployment.name}`}><div className="panel-heading"><h2>{deployment.model || deployment.name}</h2><Layers size={22} /></div><div className="model-volume">—<small>{u.tokens}</small></div><dl><div><dt>{t.name}</dt><dd>{deployment.name}</dd></div><div><dt>{t.version}</dt><dd>{deployment.version || '—'}</dd></div><div><dt>{t.sku}</dt><dd>{deployment.sku || '—'}</dd></div></dl><p className="fine-print">{t.modelHint}</p></article>)}</div>
            <section id="models" className="panel live-models"><div className="panel-heading"><div><h2>{t.models}</h2><p>{t.modelHint}<br />{inventory?.status === 'available' ? number(data.deployments.length) : '—'} · {t.count}</p></div></div>
              {data.deployments.length ? <div className="table-scroll"><table><thead><tr>{[t.name, t.model, t.version, t.sku, t.state].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.deployments.map(d =>
                <tr key={`${d.resourceId || ''}/${d.name}`}><td>{d.name}{d.resourceName && <small className="scope-id" title={d.resourceId}>{d.resourceName} · {d.subscriptionId}</small>}</td><td>{d.model || '—'}</td><td>{d.version || '—'}</td><td>{d.sku || '—'}</td><td>{d.state || '—'}</td></tr>)}</tbody></table></div> : <p className="live-empty">{t.noModels}</p>}
            </section></>}
            {section === 'optimization' && <><section className="optimization-hero panel"><div><span className="small-label">{u.opportunity}</span><h2>—</h2><p>{t.moneyHint}</p></div><Zap size={52} /></section><div className="savings-grid">{['model', 'prompt', 'cache', 'unused'].map(category => <article className="panel saving-card" key={category}><span>{u[categoryKey[category as keyof typeof categoryKey]]}</span><strong>—</strong></article>)}</div>
            <section id="optimization" className="panel live-health"><div className="panel-heading"><div><h2>{u.viewRecommendations}</h2><p>{t.moneyHint}</p></div><Zap size={24} /></div>
              <div className="live-empty"><p>{t.moneyHint}</p>{data.recommendations.map((r, i) => <article className="live-action" key={i}><strong>{r.category}</strong><p>{r.action}</p><div>{r.sourceIds.map(id => <a key={id} className="text-button" href={`#source-${id}`}>{t.sources}: {id}</a>)}</div></article>)}</div>
            </section></>}
            {section === 'foundation' && <><div className="connection-grid">{[[u.source, 'Azure Resource Manager / Monitor / Cost Management', true], [u.fabric, config?.fabricConfigured ? u.configured : u.notConnected, config?.fabricConfigured], [u.identity, session.authenticated ? u.configured : u.notConnected, session.authenticated]].map(([label, value, connected]) => <article className="panel connection-card" key={String(label)}><Database size={22} /><h3>{label}</h3><span className={`connection-state ${connected ? 'healthy' : 'watch'}`}><span className="status-dot" />{value}</span></article>)}</div>
              <p className="fine-print">{t.foundation}</p><section className="panel foundation-flow">{[[u.provider, u.providerDetail], [u.collect, u.collectDetail], [u.unify, u.unifyDetail], [u.analyze, u.analyzeDetail], [u.deliver, u.deliverDetail]].map(([title, description], index) => <div key={title}><span className="step-number">0{index + 1}</span><h3>{title}</h3><p>{description}</p></div>)}</section>
            <section id="sources" className="live-sources"><h2>{t.sources}</h2><p>{t.sourceNotice}</p>{data.sources.map(s =>
              <details className="panel source-card" id={`source-${s.id}`} key={s.id} open><summary><strong>{s.label ? metricLabel(s) : s.provider}</strong><span className={`live-status ${s.status}`}>{t[s.status]}</span></summary>
                <dl><div><dt>{t.provider}</dt><dd>{s.provider}</dd></div><div><dt>{t.operation}</dt><dd>{s.operation}</dd></div><div><dt>{t.scope}</dt><dd>{s.scope}</dd></div>
                  <div><dt>{t.window}</dt><dd>{hongKongTime(s.period.from)} → {hongKongTime(s.period.to)} · {s.period.interval}</dd></div><div><dt>{t.aggregation}</dt><dd>{s.aggregation || s.operation}</dd></div>
                  <div><dt>{t.queried}</dt><dd>{hongKongTime(s.queriedAt)}</dd></div><div><dt>{t.observed}</dt><dd>{hongKongTime(s.latestObservation)}</dd></div></dl>
                {s.stale && <p className="stale-data">{t.stale} · {t.lastSuccess}: {hongKongTime(s.lastSuccessfulQueryAt)}</p>}
                <SourceCoverage source={s} t={t} />
                {s.issues?.map(issue => <p key={issue.resourceId} title={issue.resourceId}>{issue.resourceName} · {t[issue.status]}: {issue.message}</p>)}
                {s.message && <p>{s.message}</p>}{s.supportedMetrics && <div><strong>{t.observations}</strong><p>{s.supportedMetrics.map(m => `${m.name} (${m.unit})`).join(' · ') || t.no_data}</p></div>}
              </details>)}
            </section></>}
            <footer className="data-footer"><div><span className="status-dot healthy" />Azure · {t.dataQuery}: {hongKongTime(data.queriedAt)}</div><span>{t.sourceNotice}</span></footer>
          </>}
        </>}
    </WorkspaceShell>
    <button className="assistant-launcher" disabled={!data} onClick={() => setAssistantOpen(true)}><Bot size={20} /><span>{u.assistant}</span><Sparkles size={14} /></button>
    {assistantOpen && <Dialog title={u.assistant} close={() => setAssistantOpen(false)}><div className="chat-panel"><div className="chat-intro"><span className="brand-icon"><Bot size={25} /></span><div><h3>{u.assistantSub}</h3><p>{language === 'zh' ? '直接整理目前 Azure 觀測，不查詢 Demo，也未接通生成式 AI。' : 'A summary of current Azure observations. No Demo data or generative model is used.'}</p></div></div><form onSubmit={event => { event.preventDefault(); summarize(); }}><label className="sr-only" htmlFor="live-question">{u.askPlaceholder}</label><textarea id="live-question" maxLength={500} value={question} onChange={event => setQuestion(event.target.value)} placeholder={u.askPlaceholder} /><button className="primary-button" disabled={!data || !question.trim()}>{u.ask}<ArrowRight size={16} /></button></form>{answer && <article className="chat-answer" aria-live="polite"><p>{answer.answer}</p><div className="evidence">{answer.evidence.map(item => <div key={item.label}><small>{item.label}</small><span>{item.value}</span></div>)}</div></article>}</div></Dialog>}
  </>;
}
