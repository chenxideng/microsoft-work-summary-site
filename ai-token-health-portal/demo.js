// Synthetic fixtures only. No production or partner records are imported.
export const demoApps = [
  { id: 'customer-service', name: 'Customer Service Agent', department: 'Customer Experience', customer: 'Harbour Retail', subscription: 'AI Production', environment: 'Production', model: 'GPT-4.1', owner: 'CX Platform', inputRate: 2, outputRate: 8, cacheRate: 0.5, dailyRequests: 21000, inputSize: 940, outputSize: 380, cacheRatio: 0.42, errorRatio: 0.002, throttleRatio: 0.001, latencyMs: 1350, baselineTokensPerRequest: 1320, targetCostPerRequestUSD: 0.005, budgetHKD: 22000, smallerModelEligible: false, hasBusinessOutcome: true },
  { id: 'knowledge', name: 'Internal Knowledge Agent', department: 'Operations', customer: 'Internal', subscription: 'AI Production', environment: 'Production', model: 'GPT-4.1', owner: 'Knowledge Platform', inputRate: 2, outputRate: 8, cacheRate: 0.5, dailyRequests: 15000, inputSize: 1280, outputSize: 420, cacheRatio: 0.14, errorRatio: 0.005, throttleRatio: 0.003, latencyMs: 2300, baselineTokensPerRequest: 1400, targetCostPerRequestUSD: 0.005, budgetHKD: 19000, smallerModelEligible: false, hasBusinessOutcome: true },
  { id: 'marketing', name: 'Marketing Agent', department: 'Marketing', customer: 'Harbour Retail', subscription: 'AI Production', environment: 'Production', model: 'GPT-4.1', owner: '', inputRate: 2, outputRate: 8, cacheRate: 0.5, dailyRequests: 9200, inputSize: 1540, outputSize: 810, cacheRatio: 0.04, errorRatio: 0.003, throttleRatio: 0.012, latencyMs: 3800, baselineTokensPerRequest: 1500, targetCostPerRequestUSD: 0.004, budgetHKD: 12000, smallerModelEligible: true, hasBusinessOutcome: false },
  { id: 'dev-assistant', name: 'Dev Assistant', department: 'Engineering', customer: 'Internal', subscription: 'AI Development', environment: 'Development', model: 'GPT-4.1 mini', owner: 'Developer Experience', inputRate: 0.4, outputRate: 1.6, cacheRate: 0.1, dailyRequests: 11000, inputSize: 630, outputSize: 240, cacheRatio: 0.51, errorRatio: 0.001, throttleRatio: 0.001, latencyMs: 680, baselineTokensPerRequest: 950, targetCostPerRequestUSD: 0.001, budgetHKD: 3500, smallerModelEligible: false, hasBusinessOutcome: true },
  { id: 'document', name: 'Document Intelligence', department: 'Finance', customer: 'Pacific Logistics', subscription: 'AI Production', environment: 'Production', model: 'GPT-4.1 mini', owner: 'Finance Automation', inputRate: 0.4, outputRate: 1.6, cacheRate: 0.1, dailyRequests: 8500, inputSize: 870, outputSize: 180, cacheRatio: 0.28, errorRatio: 0.002, throttleRatio: 0.001, latencyMs: 920, baselineTokensPerRequest: 1050, targetCostPerRequestUSD: 0.001, budgetHKD: 2800, smallerModelEligible: false, hasBusinessOutcome: true },
  { id: 'sandbox', name: 'Experiment Sandbox', department: 'Engineering', customer: 'Internal', subscription: 'AI Development', environment: 'Development', model: 'GPT-4.1', owner: '', inputRate: 2, outputRate: 8, cacheRate: 0.5, dailyRequests: 2300, inputSize: 1900, outputSize: 980, cacheRatio: 0, errorRatio: 0.04, throttleRatio: 0.025, latencyMs: 4500, baselineTokensPerRequest: 1900, targetCostPerRequestUSD: 0.004, budgetHKD: 1200, smallerModelEligible: true, hasBusinessOutcome: false }
];

export function generateDemo(now = new Date()) {
  const end = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const rows = [];
  for (let offset = 89; offset >= 0; offset--) {
    const day = new Date(end);
    day.setUTCDate(day.getUTCDate() - offset);
    for (const [index, app] of demoApps.entries()) {
      const season = 0.91 + 0.11 * Math.sin((89 - offset) * 0.43 + index);
      const growth = 1 + (89 - offset) * 0.003;
      const spike = app.id === 'marketing' && offset < 7 ? 1.48 : 1;
      const weekend = [0, 6].includes(day.getUTCDay()) ? 0.75 : 1;
      const requests = Math.round(app.dailyRequests * season * growth * weekend);
      const inputTokens = Math.round(requests * app.inputSize * spike);
      const outputTokens = Math.round(requests * app.outputSize * spike);
      const cachedTokens = Math.round(inputTokens * app.cacheRatio);
      const costUSD = ((inputTokens - cachedTokens) * app.inputRate + cachedTokens * app.cacheRate + outputTokens * app.outputRate) / 1e6;
      rows.push({ ...app, date: day.toISOString().slice(0, 10), requests, inputTokens, outputTokens, cachedTokens, costUSD, errors: Math.round(requests * app.errorRatio), throttles: Math.round(requests * app.throttleRatio), meanDailyP95Ms: app.latencyMs * (spike > 1 ? 1.2 : 1) });
    }
  }
  return rows;
}
