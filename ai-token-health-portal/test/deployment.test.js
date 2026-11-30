import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCaddy } from '../prepare-caddy.js';

const original = `charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  handle_path /gcps* {
    reverse_proxy 127.0.0.1:8093
  }
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}
wealth-mgmt-charlesdeng.eastasia.cloudapp.azure.com {
  reverse_proxy 127.0.0.1:8095
}
`;
test('Caddy preparation adds only the independent route and is idempotent', () => {
  const candidate = prepareCaddy(original);
  const addition = `
  # AI Consumption Control Tower
  @ai_control_tower path /ai-finops /ai-finops/*
  handle @ai_control_tower {
    reverse_proxy 127.0.0.1:8096
  }`;
  assert.equal(candidate.replace(addition, ''), original);
  assert.equal(prepareCaddy(candidate), candidate);
});
test('Caddy preparation rejects ambiguous/missing main host and conflicting route', () => {
  assert.throws(() => prepareCaddy('different.example.com {}'));
  assert.throws(() => prepareCaddy(original + original));
  assert.throws(() => prepareCaddy('charlesdeng.eastasia.cloudapp.azure.com {\n# AI Consumption Control Tower\n}'));
});
