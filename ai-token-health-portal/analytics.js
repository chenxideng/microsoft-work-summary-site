import { applyBusinessConfiguration, businessConfigurationTemplate, validateBusinessConfiguration } from './business-configuration.js';

export const dimensions = ['subscription', 'application', 'department', 'model', 'customer', 'environment'];
const defaults = businessConfigurationTemplate();
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const clamp = value => Math.max(0, Math.min(100, value));
const avg = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const ratioScore = (value, good, bad) => clamp(100 * (bad - value) / (bad - good));
const present = value => typeof value === 'number' && Number.isFinite(value);
export const statusFor = (score, policy = defaults.health) => score === null ? 'unknown'
  : score >= policy.healthyScore ? 'healthy' : score >= policy.watchScore ? 'watch' : 'action';

export function validateRows(rows) {
  if (!Array.isArray(rows)) throw new Error('Usage data must be an array.');
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw new Error('Invalid usage record.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date) throw new Error('Invalid usage date.');
    for (const field of ['id', 'name', 'subscription', 'department', 'model', 'customer', 'environment']) {
      if (typeof row[field] !== 'string' || !row[field].trim()) throw new Error(`Missing usage dimension: ${field}`);
    }
    for (const field of ['requests', 'inputTokens', 'outputTokens', 'cachedTokens', 'costUSD']) {
      if (!present(row[field]) || row[field] < 0) throw new Error(`Invalid usage measure: ${field}`);
    }
    for (const field of ['errors', 'throttles', 'meanDailyP95Ms', 'baselineTokensPerRequest', 'targetCostPerRequestUSD', 'budgetHKD', 'inputRate', 'cacheRate']) {
      if (row[field] != null && (!present(row[field]) || row[field] < 0)) throw new Error(`Invalid optional measure: ${field}`);
    }
    if (row.cachedTokens > row.inputTokens || row.errors > row.requests || row.throttles > row.requests) throw new Error('Usage measures violate request/token bounds.');
    if (!row.requests && row.inputTokens + row.outputTokens > 0) throw new Error('Tokens without requests.');
  }
  return rows;
}

export function parseFilters(query) {
  const allowed = new Set([...dimensions, 'days']);
  for (const key of Object.keys(query)) if (!allowed.has(key)) throw new Error(`Unknown filter: ${key}`);
  const result = {};
  for (const key of dimensions) {
    if (query[key] !== undefined) {
      if (typeof query[key] !== 'string' || query[key].length > 160) throw new Error(`Invalid filter: ${key}`);
      if (query[key]) result[key] = query[key];
    }
  }
  result.days = Number(query.days ?? 30);
  if (![7, 30, 60].includes(result.days)) throw new Error('Days must be 7, 30, or 60.');
  return result;
}

function metrics(rows, fx) {
  const requests = sum(rows, 'requests');
  const inputTokens = sum(rows, 'inputTokens');
  const outputTokens = sum(rows, 'outputTokens');
  const complete = field => rows.every(row => present(row[field]));
  return {
    requests, inputTokens, outputTokens, tokens: inputTokens + outputTokens,
    cachedTokens: sum(rows, 'cachedTokens'), costHKD: sum(rows, 'costUSD') * fx,
    tokensPerRequest: requests ? (inputTokens + outputTokens) / requests : null,
    costPerRequestUSD: requests ? sum(rows, 'costUSD') / requests : null,
    cacheRatio: inputTokens ? sum(rows, 'cachedTokens') / inputTokens : null,
    outputInputRatio: inputTokens ? outputTokens / inputTokens : null,
    errorRate: requests && complete('errors') ? sum(rows, 'errors') / requests : null,
    throttleRate: requests && complete('throttles') ? sum(rows, 'throttles') / requests : null,
    meanDailyP95Ms: requests && complete('meanDailyP95Ms') ? rows.reduce((v, row) => v + row.meanDailyP95Ms * row.requests, 0) / requests : null
  };
}

function health(rows, m, monthCost, policy) {
  const app = rows[rows.length - 1];
  if (!app || !m.requests) return { score: null, status: 'unknown', coverage: 0, components: [], reasons: [] };
  const checks = { cost: [], reliability: [], model: [], governance: [] };
  const reasons = [];
  const add = (group, value, code, observed, target) => {
    if (value === null) return;
    checks[group].push(value);
    if (value < policy.healthyScore) reasons.push({ code, severity: value < policy.watchScore ? 'action' : 'watch', observed, target });
  };
  const scoreRatio = (value, threshold) => ratioScore(value, threshold.good, threshold.bad);
  const baseline = app.baselineTokensPerRequest;
  add('cost', baseline > 0 ? scoreRatio(m.tokensPerRequest / baseline, policy.cost.promptGrowth) : null, 'promptGrowth', baseline > 0 ? m.tokensPerRequest / baseline - 1 : null, policy.cost.promptGrowth.good - 1);
  add('cost', app.targetCostPerRequestUSD > 0 ? scoreRatio(m.costPerRequestUSD / app.targetCostPerRequestUSD, policy.cost.costPerRequest) : null, 'costPerRequest', m.costPerRequestUSD, app.targetCostPerRequestUSD ?? null);
  add('cost', m.outputInputRatio !== null ? scoreRatio(m.outputInputRatio, policy.cost.outputRatio) : null, 'outputRatio', m.outputInputRatio, policy.cost.outputRatio.good);
  add('cost', m.cacheRatio !== null ? clamp(m.cacheRatio / policy.cost.cacheTarget * 100) : null, 'cache', m.cacheRatio, policy.cost.cacheTarget);
  add('reliability', m.errorRate !== null ? scoreRatio(m.errorRate, policy.reliability.errorRate) : null, 'errors', m.errorRate, policy.reliability.errorRate.good);
  add('reliability', m.throttleRate !== null ? scoreRatio(m.throttleRate, policy.reliability.throttleRate) : null, 'throttles', m.throttleRate, policy.reliability.throttleRate.good);
  add('reliability', m.meanDailyP95Ms !== null ? scoreRatio(m.meanDailyP95Ms, policy.reliability.latencyMs) : null, 'latency', m.meanDailyP95Ms, policy.reliability.latencyMs.good);
  add('model', typeof app.smallerModelEligible === 'boolean' ? (app.smallerModelEligible ? policy.model.eligibleScore : 100) : null, 'rightSize', app.smallerModelEligible, false);
  add('model', baseline > 0 ? scoreRatio(m.tokensPerRequest / baseline, policy.model.longContext) : null, 'longContext', m.tokensPerRequest, baseline ?? null);
  add('model', m.outputInputRatio !== null ? scoreRatio(m.outputInputRatio, policy.model.longOutput) : null, 'longOutput', m.outputInputRatio, policy.model.longOutput.good);
  add('governance', typeof app.owner === 'string' ? (app.owner.trim() ? 100 : 0) : null, 'owner', app.owner || null, 'Named owner');
  add('governance', ['Production', 'Development', 'Test'].includes(app.environment) ? 100 : 0, 'environment', app.environment, 'Production / Development / Test');
  add('governance', app.budgetHKD > 0 ? scoreRatio(monthCost / app.budgetHKD, policy.governance.budget) : null, 'budget', monthCost, app.budgetHKD ?? null);
  add('governance', typeof app.hasBusinessOutcome === 'boolean' ? (app.hasBusinessOutcome ? 100 : 0) : null, 'outcome', app.hasBusinessOutcome, true);
  const components = Object.keys(policy.weights).map(key => ({
    key, weight: policy.weights[key], score: avg(checks[key]) === null ? null : Math.round(avg(checks[key])),
    coverage: checks[key].length / ({ cost: 4, reliability: 3, model: 3, governance: 4 }[key])
  }));
  const coverage = components.reduce((v, c) => v + c.weight * c.coverage, 0);
  // Never renormalize missing dimensions into a deceptively healthy score.
  const score = components.some(c => c.weight > 0 && c.coverage < 1)
    ? null : Math.round(components.reduce((v, c) => v + c.weight * c.score, 0));
  return { score, status: statusFor(score, policy), coverage: Math.round(coverage * 100), components, reasons };
}

function opportunities(app, monthCost, fx, monthRows, policy) {
  const result = [];
  let remaining = monthCost;
  const add = (category, amount, assumption) => {
    if (amount <= 0) return;
    const savingsHKD = Math.min(remaining, amount);
    remaining -= savingsHKD;
    result.push({ id: `${app.id}-${category}`, appId: app.id, appName: app.name, category, savingsHKD, assumption, confidence: 'scenario', requiresValidation: true });
  };
  const percent = value => `${Number((value * 100).toFixed(6))}%`;
  if (app.smallerModelEligible) add('model', remaining * policy.smallerModelFraction, `${percent(policy.smallerModelFraction)} of remaining spend; benchmark a smaller model before routing changes.`);
  if (app.baselineTokensPerRequest > 0 && app.tokensPerRequest > app.baselineTokensPerRequest * policy.promptGrowthTrigger) add('prompt', remaining * policy.promptFraction, `${percent(policy.promptFraction)} of remaining spend; reduce retrieved context and bound output, then measure quality.`);
  if (app.cacheRatio !== null && app.cacheRatio < policy.cacheTarget && app.inputRate > app.cacheRate && present(app.cacheRate)) {
    const incrementalTokens = Math.max(0, sum(monthRows, 'inputTokens') * policy.cacheTarget - sum(monthRows, 'cachedTokens'));
    const rawSavings = incrementalTokens * (app.inputRate - app.cacheRate) / 1e6 * fx;
    const adjustedSavings = monthCost ? rawSavings * remaining / monthCost : 0;
    add('cache', adjustedSavings, `Increase eligible cached-input share to ${percent(policy.cacheTarget)}; savings adjusted after model/prompt scenarios. Requires provider-supported stable prefixes.`);
  }
  if (app.environment === 'Development' && !app.hasBusinessOutcome) add('unused', remaining * policy.untrackedDevelopmentFraction, `${percent(policy.untrackedDevelopmentFraction)} of remaining spend; investigate untracked development traffic, not proven waste.`);
  return result;
}

export function buildDashboard(allRows, filters = { days: 30 }, { now = new Date(), fx = 7.8, mode = 'demo', updatedAt = now.toISOString(), configuration = null } = {}) {
  validateRows(allRows);
  const settings = configuration ? validateBusinessConfiguration(configuration) : defaults;
  if (configuration) {
    if (mode !== 'live') throw new Error('Fabric business configuration may only be applied to the authenticated live usage dashboard.');
    allRows = applyBusinessConfiguration(allRows, settings);
    fx = settings.usdHkdRate;
  }
  if (!present(fx) || fx <= 0) throw new Error('Invalid USD/HKD exchange rate.');
  const today = now.toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const previousMonth = new Date(`${monthStart}T00:00:00Z`);
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
  const previousStart = previousMonth.toISOString().slice(0, 10);
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - ((filters.days ?? 30) - 1));
  const startDate = start.toISOString().slice(0, 10);
  const options = Object.fromEntries(dimensions.map(key => [key, [...new Set(allRows.filter(r => r.date <= today).map(r => key === 'application' ? r.name : r[key]))].sort()]));
  const scoped = allRows.filter(row => row.date <= today && dimensions.every(key => !filters[key] || (key === 'application' ? row.name : row[key]) === filters[key]));
  const rows = scoped.filter(row => row.date >= startDate);
  const monthRows = scoped.filter(row => row.date >= monthStart);
  const previousRows = scoped.filter(row => row.date >= previousStart && row.date < monthStart);
  const expectedPreviousDays = Math.round((Date.parse(monthStart) - Date.parse(previousStart)) / 86400000);
  const month = metrics(monthRows, fx);
  const previous = metrics(previousRows, fx);
  const monthElapsedDays = Number(today.slice(-2));
  const previousComplete = [...new Set(previousRows.map(r => r.date))].length === expectedPreviousDays;
  const monthComplete = [...new Set(monthRows.map(r => r.date))].length === monthElapsedDays;
  const projectedGrowth = previousComplete && monthComplete && previous.tokens ? ((month.tokens / monthElapsedDays) / (previous.tokens / expectedPreviousDays) - 1) * 100 : null;
  const apps = [...new Set(rows.map(row => row.id))].map(id => {
    const appRows = rows.filter(row => row.id === id).sort((a, b) => a.date.localeCompare(b.date));
    const appMonth = monthRows.filter(row => row.id === id);
    const app = appRows[appRows.length - 1];
    const m = metrics(appRows, fx);
    const monthCostHKD = sum(appMonth, 'costUSD') * fx;
    const h = health(appRows, m, monthCostHKD, settings.health);
    const daily = new Map();
    for (const row of appRows) {
      const current = daily.get(row.date) || { date: row.date, tokens: 0, costHKD: 0 };
      current.tokens += row.inputTokens + row.outputTokens;
      current.costHKD += row.costUSD * fx;
      daily.set(row.date, current);
    }
    return { id, name: app.name, model: app.model, department: app.department, environment: app.environment, owner: app.owner ?? null, budgetHKD: app.budgetHKD ?? null, baselineTokensPerRequest: app.baselineTokensPerRequest ?? null, inputRate: app.inputRate ?? null, cacheRate: app.cacheRate ?? null, smallerModelEligible: app.smallerModelEligible ?? null, hasBusinessOutcome: app.hasBusinessOutcome ?? null, ...m, monthCostHKD, health: h, trend: [...daily.values()], opportunities: opportunities({ ...app, ...m }, monthCostHKD, fx, appMonth, settings.optimization) };
  }).sort((a, b) => b.tokens - a.tokens);
  const validScore = apps.length && apps.every(app => app.health.score !== null);
  const totalTokens = sum(rows, 'inputTokens') + sum(rows, 'outputTokens');
  const healthScore = validScore && totalTokens ? Math.round(apps.reduce((v, app) => v + app.health.score * app.tokens, 0) / totalTokens) : null;
  const healthComponents = Object.keys(settings.health.weights).map(key => {
    const scored = apps.map(app => ({ app, component: app.health.components.find(c => c.key === key) }));
    return { key, weight: settings.health.weights[key], score: totalTokens && scored.every(({ component }) => component?.coverage === 1) ? Math.round(scored.reduce((v, { app, component }) => v + component.score * app.tokens, 0) / totalTokens) : null };
  });
  const trend = [];
  for (let day = new Date(start); day.toISOString().slice(0, 10) <= today; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    const daily = rows.filter(row => row.date === date);
    trend.push({ date, tokens: daily.length ? sum(daily, 'inputTokens') + sum(daily, 'outputTokens') : null, costHKD: daily.length ? sum(daily, 'costUSD') * fx : null });
  }
  const recommendations = apps.flatMap(app => app.opportunities).sort((a, b) => b.savingsHKD - a.savingsHKD);
  const models = [...new Set(rows.map(r => r.model))].map(model => ({ name: model, ...metrics(rows.filter(r => r.model === model), fx) }));
  return {
    mode, updatedAt, period: { from: startDate, to: today, days: filters.days ?? 30 }, filters, options,
    pricing: { currency: 'HKD', fx, fxSource: mode === 'demo' ? 'Illustrative fixed rate' : configuration ? 'Fabric SQL business configuration' : 'Configured USD/HKD rate', costType: 'estimated', source: mode === 'demo' ? 'Illustrative GPT-4.1 rate card, not a quote or bill' : 'Fabric usage_cost_usd estimates; reconcile with Azure Cost Management' },
    overview: { monthTokens: month.tokens, monthCostHKD: month.costHKD, dailyRateGrowthPercent: projectedGrowth, healthScore, healthStatus: statusFor(healthScore, settings.health), coverage: apps.length ? Math.round(avg(apps.map(a => a.health.coverage))) : 0, requests: sum(rows, 'requests'), potentialSavingsHKD: recommendations.reduce((v, r) => v + r.savingsHKD, 0), monthComplete },
    healthComponents, trend, apps, models, recommendations,
    quality: { availableDays: trend.filter(d => d.tokens !== null).length, expectedDays: trend.length, source: mode === 'demo' ? 'Synthetic demo fixtures' : 'Fabric Lakehouse SQL Endpoint', rawPromptsStored: false }
  };
}

export function answerQuestion(dashboard, question, language = 'en') {
  const zh = language === 'zh';
  if (!dashboard.apps.length) return { answer: zh ? '目前篩選範圍沒有資料。請調整篩選條件。' : 'No data is available for these filters. Adjust the selection.', evidence: [], engine: 'deterministic-analytics' };
  const app = dashboard.apps.find(a => question.toLowerCase().includes(a.name.toLowerCase()) || (a.id === 'marketing' && /marketing|營銷|行銷|市場/.test(question.toLowerCase())));
  const candidates = app ? [app] : [...dashboard.apps].sort((a, b) => (a.health.score ?? 101) - (b.health.score ?? 101));
  const focus = candidates[0];
  const money = value => `HK$${Math.round(value).toLocaleString('en-US')}`;
  let answer;
  if (/smaller|model|模型|right.?siz/i.test(question)) {
    const eligible = dashboard.apps.filter(a => a.smallerModelEligible);
    answer = zh ? `可優先評估較小模型：${eligible.map(a => a.name).join('、') || '目前沒有已標註的應用'}。這是候選場景，不代表已驗證；必須先比較任務品質、延遲及成本。` : `Smaller-model evaluation candidates: ${eligible.map(a => a.name).join(', ') || 'none tagged in the current selection'}. These are candidates, not validated migrations. Benchmark task quality, latency and cost before changing routing.`;
  } else if (/increase|spike|last week|上升|增加|突增|上週/i.test(question)) {
    const byWeek = (app ? app.trend : dashboard.trend).filter(d => d.tokens !== null).slice(-14);
    const contiguous = byWeek.length === 14 && (Date.parse(byWeek[13].date) - Date.parse(byWeek[0].date)) / 86400000 === 13;
    if (!contiguous) answer = zh ? '需要兩個完整的七日區間才能比較。請選擇 30 或 60 天，並確認資料無缺漏。' : 'Two complete seven-day windows are required. Select 30 or 60 days and verify there are no missing observations.';
    else {
      const before = byWeek.slice(0, 7).reduce((s, d) => s + d.tokens, 0);
      const after = byWeek.slice(7).reduce((s, d) => s + d.tokens, 0);
      const growth = before ? ((after / before - 1) * 100).toFixed(1) : null;
      const scope = app ? app.name : (zh ? '目前篩選範圍' : 'the current filters');
      const costBefore = byWeek.slice(0, 7).reduce((s, d) => s + d.costHKD, 0);
      const costAfter = byWeek.slice(7).reduce((s, d) => s + d.costHKD, 0);
      answer = zh ? `${scope} 的最近七天 Token ${growth === null ? '缺少可比較基準' : `較前七天變動 ${growth}%`}，成本由 ${money(costBefore)} 變為 ${money(costAfter)}。${focus.name} 的 Token/request 為 ${Math.round(focus.tokensPerRequest)}，快取比例 ${Math.round(focus.cacheRatio * 100)}%。這些是觀察值；確認根因需請求層級追蹤，不能只靠相關性判斷。` : `For ${scope}, token usage in the latest seven days ${growth === null ? 'has no non-zero comparison baseline' : `changed ${growth}% versus the preceding seven days`}; estimated cost changed from ${money(costBefore)} to ${money(costAfter)}. ${focus.name} averages ${Math.round(focus.tokensPerRequest)} tokens/request with ${Math.round(focus.cacheRatio * 100)}% cached input. These are observations, not proven causes; confirm with request-level traces.`;
    }
  } else if (/efficien|worst|health|效率|健康|最差/i.test(question)) {
    answer = zh ? `${focus.name} 的健康評分為 ${focus.health.score ?? '資料不足'}/100，Token/request 為 ${Math.round(focus.tokensPerRequest)}。優先檢查快取、上下文長度、模型適配及治理標籤。評分反映設定的政策門檻，不是業界標準。` : `${focus.name} has a health score of ${focus.health.score ?? 'insufficient data'}/100 and ${Math.round(focus.tokensPerRequest)} tokens/request. Review caching, context length, model suitability and governance tags. Scores reflect configured policy thresholds, not an industry standard.`;
  } else if (/cost|optimi|saving|成本|優化|節省/i.test(question)) {
    const items = app ? app.opportunities : dashboard.recommendations;
    answer = zh ? `目前範圍的本月累計支出優化情境為 ${money(items.reduce((v, r) => v + r.savingsHKD, 0))}。先做模型及品質基準測試，再驗證 Prompt 與快取；各項情境依序套用，避免重複計算。不是保證節省，也不是整月預測。` : `Optimization scenarios against current month-to-date spend total ${money(items.reduce((v, r) => v + r.savingsHKD, 0))}. Benchmark model quality first, then validate prompt and caching changes. Scenarios are applied sequentially to avoid double counting; this is neither guaranteed savings nor a full-month forecast.`;
  } else {
    answer = zh ? '我可以根據目前的資料和篩選，分析用量變動、健康評分、模型候選及成本優化。請問具體問題；目前使用可追溯的規則分析，不是生成式模型。' : 'Ask about usage changes, health scores, smaller-model candidates or optimization in the current filters. This assistant uses traceable rules-based analytics, not a generative model.';
  }
  return { answer, evidence: [{ label: 'Source', value: dashboard.quality.source }, { label: 'Period', value: `${dashboard.period.from} to ${dashboard.period.to}` }, { label: 'Application', value: focus.name }, { label: 'Estimated MTD cost', value: money(focus.monthCostHKD) }], engine: 'deterministic-analytics' };
}
