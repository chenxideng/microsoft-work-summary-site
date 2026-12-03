export const configurationError = (message, status = 400) => Object.assign(new Error(message), { status });

export function businessConfigurationTemplate() {
  return {
    schemaVersion: 1,
    usdHkdRate: 7.8,
    health: {
      healthyScore: 80, watchScore: 65,
      weights: { cost: 0.3, reliability: 0.25, model: 0.25, governance: 0.2 },
      cost: {
        promptGrowth: { good: 1, bad: 1.75 },
        costPerRequest: { good: 1, bad: 2.5 },
        outputRatio: { good: 0.35, bad: 1 },
        cacheTarget: 0.35
      },
      reliability: {
        errorRate: { good: 0.005, bad: 0.05 },
        throttleRate: { good: 0.002, bad: 0.03 },
        latencyMs: { good: 1500, bad: 6000 }
      },
      model: {
        eligibleScore: 45,
        longContext: { good: 1.1, bad: 2 },
        longOutput: { good: 0.4, bad: 1 }
      },
      governance: { budget: { good: 1, bad: 1.5 } }
    },
    optimization: {
      smallerModelFraction: 0.45, promptGrowthTrigger: 1.15,
      promptFraction: 0.12, cacheTarget: 0.35, untrackedDevelopmentFraction: 0.15
    },
    applications: [],
    models: []
  };
}

const plain = value => Boolean(value) && Object.getPrototypeOf(value) === Object.prototype;
const exact = (value, names, label) => {
  if (!plain(value) || Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) {
    throw configurationError(`Provide the exact business configuration fields for ${label}; unknown, identity or credential fields are not accepted.`);
  }
};
const number = (value, min, max, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw configurationError(`Business configuration ${label} must be a finite number between ${min} and ${max}.`);
  }
};
const name = (value, label) => {
  if (typeof value !== 'string' || value.length < 1 || value.length > 160
    || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) {
    throw configurationError(`Provide the exact application/model identifier for ${label} (1-160 characters).`);
  }
};
const applicationNumbers = ['budgetHKD', 'baselineTokensPerRequest', 'targetCostPerRequestUSD'];
const applicationBooleans = ['smallerModelEligible', 'hasBusinessOutcome'];

export function validateBusinessConfiguration(input) {
  const template = businessConfigurationTemplate();
  exact(input, Object.keys(template), 'document');
  if (input.schemaVersion !== 1) throw configurationError('Business configuration schemaVersion must be 1.');
  if (JSON.stringify(input).length > 60000) throw configurationError('Business configuration exceeds the 60,000-character document limit.');
  const validateNumericTree = (value, shape, label) => {
    exact(value, Object.keys(shape), label);
    for (const [key, expected] of Object.entries(shape)) {
      if (plain(expected)) validateNumericTree(value[key], expected, `${label}.${key}`);
      else number(value[key], 0, 1e9, `${label}.${key}`);
    }
    if (Object.hasOwn(shape, 'good') && value.good >= value.bad) {
      throw configurationError(`Business configuration ${label}.good must be less than .bad.`);
    }
  };
  number(input.usdHkdRate, 0.000001, 1000, 'usdHkdRate');
  validateNumericTree(input.health, template.health, 'health');
  validateNumericTree(input.optimization, template.optimization, 'optimization');
  const h = input.health, o = input.optimization;
  number(h.healthyScore, 0, 100, 'health.healthyScore');
  number(h.watchScore, 0, 100, 'health.watchScore');
  if (h.watchScore >= h.healthyScore) throw configurationError('The watch score must be less than the healthy score.');
  for (const [key, weight] of Object.entries(h.weights)) number(weight, 0, 1, `health.weights.${key}`);
  if (Math.abs(Object.values(h.weights).reduce((a, b) => a + b, 0) - 1) > 1e-9) {
    throw configurationError('Business health weights must sum to 1 without renormalizing missing evidence.');
  }
  number(h.cost.cacheTarget, 0.000001, 1, 'health.cost.cacheTarget');
  number(h.model.eligibleScore, 0, 100, 'health.model.eligibleScore');
  for (const key of ['errorRate', 'throttleRate']) {
    number(h.reliability[key].good, 0, 1, `health.reliability.${key}.good`);
    number(h.reliability[key].bad, 0, 1, `health.reliability.${key}.bad`);
  }
  for (const key of ['smallerModelFraction', 'promptFraction', 'cacheTarget', 'untrackedDevelopmentFraction']) {
    number(o[key], 0, 1, `optimization.${key}`);
  }
  for (const [label, items] of [['applications', input.applications], ['models', input.models]]) {
    if (!Array.isArray(items) || items.length > 100) throw configurationError(`Business ${label} must contain at most 100 explicit entries.`);
    const seen = new Set();
    for (const item of items) {
      if (!plain(item)) throw configurationError(`Invalid ${label} configuration entry.`);
      const identity = label === 'applications' ? 'id' : 'name';
      const fields = label === 'applications' ? [...applicationNumbers, ...applicationBooleans] : ['inputRate', 'cacheRate'];
      if (!Object.hasOwn(item, identity) || Object.keys(item).length < 2
        || Object.keys(item).some(key => key !== identity && !fields.includes(key))) {
        throw configurationError(`Only the documented ${label} planning fields and identifier are permitted.`);
      }
      name(item[identity], label);
      if (seen.has(item[identity])) throw configurationError(`Duplicate ${label} identifier.`);
      seen.add(item[identity]);
      for (const field of fields) if (Object.hasOwn(item, field)) {
        if (applicationBooleans.includes(field)) {
          if (typeof item[field] !== 'boolean') throw configurationError(`${field} must be an explicit boolean.`);
        } else number(item[field], 0, 1e15, field);
      }
      if (label === 'models' && Object.hasOwn(item, 'cacheRate') && Object.hasOwn(item, 'inputRate')
        && item.cacheRate > item.inputRate) throw configurationError('A configured cached input rate cannot exceed its configured normal input rate.');
    }
  }
  return structuredClone(input);
}

export function applyBusinessConfiguration(rows, configuration) {
  const applications = new Map(configuration.applications.map(item => [item.id, item]));
  const models = new Map(configuration.models.map(item => [item.name, item]));
  return rows.map(row => {
    const app = applications.get(row.id), model = models.get(row.model);
    const result = { ...row };
    for (const key of [...applicationNumbers, ...applicationBooleans]) {
      if (app && Object.hasOwn(app, key)) result[key] = app[key];
    }
    for (const key of ['inputRate', 'cacheRate']) {
      if (model && Object.hasOwn(model, key)) result[key] = model[key];
    }
    return result;
  });
}
