import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { generateDemo } from './demo.js';
import { alertError, alertWindow, evaluateAlert, transitionAlert, validateAlert } from './alerts.js';

export const demoFabric = {
  tenantId: '72f988bf-86f1-41af-91ab-2d7cd011db47',
  workspaceId: '6c3b0e5a-5efe-4ccd-854d-bd0039e7f87b',
  databaseId: '5e2c478f-f1ea-410e-aee7-c5e93064846b',
  lakehouseId: '20743214-7a54-436a-92a4-fdd2a2815ca3'
};
const subscription = '00000000-0000-4000-8000-000000000001';
const resource = `/subscriptions/${subscription}/resourceGroups/synthetic-demo/providers/Microsoft.CognitiveServices/accounts/synthetic-ai`;
const text = (en, zh) => ({ en, zh });
const playbooks = {
  window: {
    owner: text('Application owner + AI platform team', '應用負責人 + AI 平台團隊'),
    alertTitle: text('Rolling token limit exceeded', '滾動時段 Token 用量超標'),
    recovery: text('After the simulated mitigation, a full rolling window has passed with usage below the limit. Acknowledgment alone did not resolve the incident.',
      '模擬處理後，已經過一個完整滾動窗口，用量回到門檻以下。單純確認告警不會解除超標。'),
    actions: [
      text('Application owner: inspect request volume, prompt size and retry counts to identify the driver.', '應用負責人：核對請求量、Prompt 長度及重試次數，確認用量來源。'),
      text('AI platform team: simulate an approved retry limit or prompt/caching improvement; assess user impact first.', 'AI 平台團隊：模擬經批准的重試上限或 Prompt／快取改善，先評估用戶影響。'),
      text('Operations: verify a complete window of lower usage and check application errors before closing.', '維運團隊：確認完整窗口用量下降，並檢查應用錯誤後再結案。')
    ]
  },
  spike: {
    owner: text('FinOps analyst + application owner', 'FinOps 分析人員 + 應用負責人'),
    alertTitle: text('Usage has exceeded its seven-day baseline', '用量超過七天歷史基線'),
    recovery: text('A complete rolling window returns to its historical pattern. The seven-day same-UTC-window baseline remains unchanged; a suspected cause still needs evidence.',
      '完整滾動窗口已回到歷史模式；七天相同 UTC 時段基線保持不變，疑似原因仍須有證據支持。'),
    actions: [
      text('FinOps: compare seven complete same-UTC windows, and distinguish planned growth from an anomaly.', 'FinOps：比較七個完整相同 UTC 時段，區分計劃增長與異常。'),
      text('Application owner: inspect deployment changes, model routing and retry logs before attributing a cause.', '應用負責人：核對部署變更、模型路由及重試紀錄，避免未經驗證便歸因。'),
      text('AI platform team: simulate an approved mitigation and verify both usage and response quality.', 'AI 平台團隊：模擬經批准的改善措施，同時驗證用量及回覆品質。')
    ]
  },
  overnight: {
    owner: text('Sandbox owner + operations', 'Sandbox 負責人 + 維運團隊'),
    alertTitle: text('After-hours sandbox consumption detected', '偵測到非辦公時段 Sandbox 用量'),
    recovery: text('The monitored night interval has ended, including the ingestion allowance. The evaluator is now outside schedule, not proof that cumulative usage fell or that the workload was stopped. Review the next night.',
      '監控夜間時段已結束，並計入資料延遲緩衝；評估結果為非監控時段，並不代表累計用量下降或已停止工作負載。下一晚仍須覆核。'),
    actions: [
      text('Sandbox owner: confirm whether the overnight job is intended and identify its business owner.', 'Sandbox 負責人：確認夜間工作是否符合預期，並找到業務負責人。'),
      text('Operations: simulate an approved job-schedule correction; do not stop a business workload without review.', '維運團隊：模擬經批准的工作排程修正，不在未審核時停止業務工作負載。'),
      text('Operations: review the completed night interval and plan a check for the next monitored night.', '維運團隊：覆核已完成的夜間時段，並安排下一個監控夜晚的檢查。')
    ]
  },
  budget: {
    owner: text('FinOps owner + budget approver', 'FinOps 負責人 + 預算審批人'),
    alertTitle: text('Monthly budget exceeded', '每月預算超標'),
    recovery: text('Simulated approved budget revision: HKD 2,000 → HKD 3,000. Reported spend stays HKD 2,500. This clears the guardrail under the revised budget; it is not a saving or refund.',
      '模擬經批准的預算修訂：HKD 2,000 → HKD 3,000。已報費用保持 HKD 2,500；只是修訂後不再超出預算，不代表節省或退款。'),
    actions: [
      text('FinOps: reconcile native-currency billing meters, delayed charges and the remaining monthly forecast.', 'FinOps：核對原幣別帳單 Meter、延遲入帳費用及餘下月份預測。'),
      text('Budget approver: simulate reviewing and approving a revised HKD 3,000 budget, not an automatic increase.', '預算審批人：模擬審核及批准 HKD 3,000 新預算，並非自動提高限額。'),
      text('FinOps: retain the HKD 2,500 reported spend and agree a separate consumption reduction plan.', 'FinOps：保留 HKD 2,500 已報費用，另行訂定用量降低計劃。')
    ]
  }
};
const scenario = (id, name, kind, threshold, severity, recent, historical, title, action) => ({
  id, title, action, recent, historical, playbook: structuredClone(playbooks[id]),
  policy: { name, subscription, resource, metric: kind === 'budget' ? 'cost' : 'tokens', kind,
    threshold, windowMinutes: kind === 'budget' ? 1440 : 30, timezone: 'Asia/Hong_Kong',
    startHour: 20, endHour: 8, consecutive: 1, cooldownMinutes: 60, severity,
    enabled: true, currency: kind === 'budget' ? 'HKD' : null }
});

export function createDemoContent(now = new Date()) {
  const scenarioAt = `${now.toISOString().slice(0, 10)}T13:00:00.000Z`;
  return {
    scenarioAt, rows: generateDemo(new Date(scenarioAt)),
    scenarios: [
      scenario('window', 'Marketing · 30-minute token limit', 'threshold', 1000000, 'critical', 300000, 75000,
        { en: 'Marketing is consuming too fast', zh: 'Marketing 用量正在快速增加' },
        { en: 'Inspect the recent request volume and prompt length. Check retries before changing limits.',
          zh: '先檢查近期請求量、Prompt 長度及重試次數，再決定是否調整限額。' }),
      scenario('spike', 'Marketing · historical spike', 'spike', 3, 'warning', 300000, 75000,
        { en: 'Usage is above its usual pattern', zh: '用量偏離平日模式' },
        { en: 'Compare the same UTC window across seven days. A spike is evidence to investigate, not proof of a cause.',
          zh: '比較過去七天相同 UTC 時段；異常是調查線索，並不代表已證實原因。' }),
      scenario('overnight', 'Sandbox · out-of-hours guardrail', 'schedule', 100000, 'warning', 30000, 10000,
        { en: 'The sandbox is active after hours', zh: 'Sandbox 在非辦公時段仍有用量' },
        { en: 'Confirm the run is intentional with the workload owner. Review scheduled experiments and retry loops.',
          zh: '向工作負載負責人確認是否為預期執行，並檢查實驗排程及重試迴圈。' }),
      scenario('budget', 'AI portfolio · monthly budget', 'budget', 2000, 'warning', 1250, 0,
        { en: 'Monthly spending is within budget', zh: '本月費用仍在預算內' },
        { en: 'HK$750 remains in this illustrative budget. Billing can arrive late; continue reconciling actual charges.',
          zh: '此示範預算尚餘 HK$750；帳務可能延遲，仍需持續核對實際費用。' })
    ]
  };
}

export const contentHash = content => createHash('sha256').update(JSON.stringify(content)).digest('hex');
export function upgradeDemoPlaybooks(content) {
  const updated = structuredClone(content);
  for (const item of updated.scenarios) {
    if (!playbooks[item.id]) throw new Error('Unknown public demo scenario; refusing content migration.');
    if (!item.playbook) item.playbook = structuredClone(playbooks[item.id]);
  }
  return updated;
}
export function validateDemoSnapshot(snapshot) {
  if (snapshot?.schemaVersion !== 1 || snapshot.workspaceId !== demoFabric.workspaceId
    || snapshot.databaseId !== demoFabric.databaseId || !Number.isFinite(Date.parse(snapshot.publishedAt))
    || contentHash(snapshot.content) !== snapshot.contentHash
    || !Number.isFinite(Date.parse(snapshot.content?.scenarioAt))
    || !Array.isArray(snapshot.content?.rows) || snapshot.content.rows.length !== 540
    || !Array.isArray(snapshot.content?.scenarios) || snapshot.content.scenarios.length !== 4) {
    throw new Error('Invalid Fabric-published demo snapshot. Refusing to substitute local data.');
  }
  const bilingual = value => ['en', 'zh'].every(language => typeof value?.[language] === 'string' && value[language].trim());
  for (const item of snapshot.content.scenarios) {
    validateAlert(item.policy);
    if (!bilingual(item.playbook?.owner) || !bilingual(item.playbook?.alertTitle)
      || !bilingual(item.playbook?.recovery) || !Array.isArray(item.playbook?.actions) || item.playbook.actions.length !== 3
      || !item.playbook.actions.every(bilingual)) {
      throw new Error('Invalid Fabric demo playbook. Publish the explicit playbook upgrade before deploying.');
    }
  }
  return snapshot;
}

export function readDemoSnapshot() {
  const file = new URL('./demo-snapshot.json', import.meta.url);
  return existsSync(file) ? validateDemoSnapshot(JSON.parse(readFileSync(file, 'utf8'))) : null;
}

export function demoProvenance(snapshot) {
  return snapshot ? {
    mode: 'fabric_published_snapshot', source: 'Fabric SQL Database',
    workspaceId: snapshot.workspaceId, databaseId: snapshot.databaseId,
    workspaceUrl: `https://msit.powerbi.com/groups/${snapshot.workspaceId}/list`,
    publishedAt: snapshot.publishedAt, contentHash: snapshot.contentHash,
    runtimeConnection: false, synthetic: true
  } : { mode: 'local_fixture', source: 'Local synthetic development fixtures',
    publishedAt: null, runtimeConnection: false, synthetic: true };
}

export function previewDemoAlert(content, body) {
  if (!body || Object.keys(body).some(key => !['scenarioId', 'threshold', 'windowMinutes', 'missing'].includes(key))
    || typeof body.scenarioId !== 'string' || (body.missing !== undefined && typeof body.missing !== 'boolean')) {
    throw alertError('Provide a demonstration scenario and supported preview fields.');
  }
  const item = content.scenarios.find(value => value.id === body.scenarioId);
  if (!item) throw alertError('Unknown demonstration scenario.');
  const policy = validateAlert({ ...item.policy,
    ...(body.threshold !== undefined ? { threshold: body.threshold } : {}),
    ...(body.windowMinutes !== undefined ? { windowMinutes: body.windowMinutes } : {}) });
  const now = new Date(content.scenarioAt);
  const window = alertWindow(policy, now);
  const samples = [];
  for (let time = window.to - 8 * 86400000; time < window.to; time += 300000) {
    if (body.missing && time === window.to - 300000) continue;
    samples.push({ time: new Date(time).toISOString(), value: time >= window.to - 3600000 ? item.recent : item.historical });
  }
  const observation = policy.metric === 'cost' ? {
    amounts: body.missing ? [] : [{ currency: 'HKD', daily: [{ date: content.scenarioAt.slice(0, 10), amount: item.recent }] }],
    latestObservation: body.missing ? null : content.scenarioAt
  } : { samples };
  const evaluation = evaluateAlert(policy, observation, now);
  return { ...evaluation, source: 'Synthetic demonstration observations', analysisSource: 'Shared production alert evaluator; synthetic inputs',
    policy, preview: true, persisted: false, notificationSent: false };
}

export function demoAlertInventory(content, provenance) {
  return { provenance, scenarioAt: content.scenarioAt,
    scenarios: content.scenarios.map(item => ({
      id: item.id, title: item.title, action: item.action, policy: item.policy,
      playbook: item.playbook, replay: replayDemoAlert(content, item.id),
      evaluation: previewDemoAlert(content, { scenarioId: item.id }),
      timeline: Array.from({ length: 24 }, (_, i) => ({
        time: new Date(alertWindow(item.policy, new Date(content.scenarioAt)).to - (120 - i * 5) * 60000).toISOString(),
        value: i < 12 ? item.historical : item.recent
      }))
    })) };
}

export function replayDemoAlert(content, scenarioId) {
  const item = content.scenarios.find(value => value.id === scenarioId);
  if (!item) throw alertError('Unknown demonstration scenario.');
  const rule = validateAlert(item.policy), start = new Date(content.scenarioAt);
  const initial = alertWindow(rule, start);
  const triggerAt = +start + (rule.kind === 'budget' ? 5 : rule.windowMinutes) * 60000;
  const reminderAt = triggerAt + rule.cooldownMinutes * 60000;
  let recoverAt = reminderAt + (rule.kind === 'budget' ? 5 : rule.windowMinutes) * 60000;
  if (rule.kind === 'schedule') {
    recoverAt = reminderAt;
    do { recoverAt += 300000; } while (alertWindow(rule, new Date(recoverAt)).active && recoverAt - reminderAt < 48 * 3600000);
  }
  const quietFrom = alertWindow(rule, new Date(reminderAt)).to;
  const normal = rule.kind === 'spike' ? item.historical : Math.floor(rule.threshold / (2 * ((initial.to - initial.from) / 300000)));
  const samples = [];
  for (let time = initial.to - 8 * 86400000; time < alertWindow(rule, new Date(recoverAt)).to; time += 300000) {
    samples.push({ time: new Date(time).toISOString(),
      value: time < initial.from ? item.historical : time < initial.to || time >= quietFrom ? normal : item.recent });
  }
  let previous = {};
  return [ +start, triggerAt, reminderAt, recoverAt ].map((time, index) => {
    const policy = { ...rule, ...(rule.kind === 'budget' && index === 3 ? { threshold: rule.threshold * 1.5 } : {}) };
    const at = new Date(time), spend = rule.threshold * (index === 0 ? 0.625 : 1.25);
    const observation = rule.kind === 'budget' ? {
      amounts: [{ currency: rule.currency, daily: [{ date: at.toISOString().slice(0, 10), amount: spend }] }],
      latestObservation: at.toISOString()
    } : { samples };
    const evaluation = { ...evaluateAlert(policy, observation, at), source: 'Synthetic demonstration observations',
      analysisSource: 'Shared production evaluator and state machine; synthetic inputs' };
    const transition = transitionAlert(policy, previous, evaluation);
    previous = transition.state;
    return { phase: ['normal', 'firing', 'reminder', 'recovered'][index], at: at.toISOString(),
      evaluation, event: transition.event?.type || null, firing: previous.firing === true,
      synthetic: true, persisted: false, notificationSent: false };
  });
}
