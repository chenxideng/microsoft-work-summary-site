import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash, createDemoContent, demoAlertInventory, demoFabric, demoProvenance, previewDemoAlert, replayDemoAlert, upgradeDemoPlaybooks, validateDemoSnapshot } from '../demo-content.js';
import { createApp } from '../server.js';
import { createPublicationCredential } from '../publish-demo.js';
const content = createDemoContent(new Date('2026-11-11T13:00:00Z'));
const snapshot = () => ({ schemaVersion: 1, ...demoFabric, publishedAt: '2026-11-11T14:00:00Z', contentHash: contentHash(content), content });

test('publication selects the explicit existing CLI profile without combining incompatible tenant flags or accepting another tenant token', async () => {
  const options = [], scopes = [];
  let tokenTenant = demoFabric.tenantId;
  class Credential {
    constructor(value) { options.push(value); }
    async getToken(scope) {
      scopes.push(scope);
      return { token: `header.${Buffer.from(JSON.stringify({ tid: tokenTenant })).toString('base64url')}.fixture`,
        expiresOnTimestamp: Date.now() + 3600000 };
    }
  }
  const accountId = '12345678-1234-4234-8234-123456789012';
  const credential = createPublicationCredential(accountId, Credential);
  await credential.getToken('https://api.fabric.microsoft.com/.default');
  await credential.getToken('https://database.windows.net/.default');
  assert.deepEqual(options, [{ processTimeoutInMs: 20000, subscription: accountId }]);
  await assert.rejects(credential.getToken('https://graph.microsoft.com/.default'), /limited/);
  assert.equal(scopes.length, 2);
  tokenTenant = accountId;
  await assert.rejects(credential.getToken('https://api.fabric.microsoft.com/.default'), /different tenant/);
  const legacy = createPublicationCredential(undefined, Credential);
  assert.deepEqual(options[1], { processTimeoutInMs: 20000, tenantId: demoFabric.tenantId });
  assert.ok(legacy);
  assert.throws(() => createPublicationCredential('unexpected profile', Credential), /explicitly authorized/);
});

test('Fabric publication is bound to the new workspace and detects corrupt content', () => {
  assert.equal(validateDemoSnapshot(snapshot()).content.rows.length, 540);
  assert.equal(demoProvenance(snapshot()).runtimeConnection, false);
  assert.equal(demoProvenance(null).mode, 'local_fixture');
  for (const change of [{ workspaceId: 'other' }, { contentHash: 'invalid' }, { schemaVersion: 2 }]) {
    assert.throws(() => validateDemoSnapshot({ ...snapshot(), ...change }), /Invalid Fabric/);
  }
});
test('all four Fabric demo policies use the production evaluator with exact thresholds and missing-data behavior', () => {
  const normal = previewDemoAlert(content, { scenarioId: 'window', threshold: 1800000 });
  assert.equal(normal.value, 1800000);
  assert.equal(normal.status, 'normal');
  assert.equal(previewDemoAlert(content, { scenarioId: 'window', threshold: 1799999 }).status, 'breached');
  assert.equal(previewDemoAlert(content, { scenarioId: 'window', windowMinutes: 15 }).value, 900000);
  const spike = previewDemoAlert(content, { scenarioId: 'spike' });
  assert.equal(spike.baseline, 450000);
  assert.equal(spike.value / spike.baseline, 4);
  assert.equal(previewDemoAlert(content, { scenarioId: 'overnight' }).status, 'breached');
  assert.equal(previewDemoAlert(content, { scenarioId: 'budget' }).value, 1250);
  assert.equal(previewDemoAlert(content, { scenarioId: 'budget' }).status, 'normal');
  for (const scenarioId of ['window', 'spike', 'budget']) {
    const result = previewDemoAlert(content, { scenarioId, missing: true });
    assert.equal(result.status, 'no_data');
    assert.equal(result.notificationSent, false);
    assert.equal(result.persisted, false);
    assert.equal(result.source, 'Synthetic demonstration observations');
  }
  const inventory = demoAlertInventory(content, demoProvenance(snapshot()));
  assert.equal(inventory.scenarios.filter(s => s.evaluation.status === 'breached').length, 3);
  assert.equal(inventory.scenarios[0].timeline.slice(-6).reduce((s, p) => s + p.value, 0), normal.value);
});
test('demo preview rejects invalid inputs and cannot target a real resource', () => {
  for (const body of [null, {}, { scenarioId: 'other' }, { scenarioId: 'window', threshold: -1 },
    { scenarioId: 'window', resource: '/private' }, { scenarioId: 'window', windowMinutes: 1 }, { scenarioId: 'window', missing: 'true' }]) {
    assert.throws(() => previewDemoAlert(content, body));
  }
});
test('all four lifecycle replays produce real state-machine firing, cooldown reminder and recovery without side effects', () => {
  const before = contentHash(content);
  for (const item of content.scenarios) {
    const frames = replayDemoAlert(content, item.id);
    assert.deepEqual(frames.map(frame => frame.event), [null, 'firing', 'reminder', 'recovered']);
    assert.deepEqual(frames.map(frame => frame.firing), [false, true, true, false]);
    assert.deepEqual(frames.map(frame => frame.evaluation.status),
      ['normal', 'breached', 'breached', item.id === 'overnight' ? 'inactive' : 'normal']);
    assert.equal(Date.parse(frames[2].at) - Date.parse(frames[1].at), 60 * 60000);
    for (const frame of frames) {
      assert.equal(frame.synthetic, true);
      assert.equal(frame.persisted, false);
      assert.equal(frame.notificationSent, false);
      assert.equal(frame.evaluation.source, 'Synthetic demonstration observations');
    }
    if (item.id === 'window') {
      assert.equal(frames[1].evaluation.value, 1800000);
      assert.equal(frames[2].evaluation.value, 1800000);
      assert.equal(frames[3].evaluation.value, 499998);
      assert.equal(Date.parse(frames[3].at) - Date.parse(frames[2].at), 30 * 60000);
    }
    if (item.id === 'spike') assert.ok(frames.every(frame => frame.evaluation.baseline === 450000));
  }
  assert.equal(contentHash(content), before);
  assert.throws(() => replayDemoAlert(content, 'private'), /Unknown demonstration/);
});
test('budget recovery preserves cumulative billed spend and explicitly raises only the synthetic budget', () => {
  const frames = replayDemoAlert(content, 'budget');
  assert.deepEqual(frames.map(frame => frame.evaluation.value), [1250, 2500, 2500, 2500]);
  assert.deepEqual(frames.map(frame => frame.evaluation.threshold), [2000, 2000, 2000, 3000]);
  assert.match(content.scenarios.find(item => item.id === 'budget').playbook.recovery.en, /not a saving or refund/);
});
test('additive playbook upgrade preserves authored content and fails closed on unknown or malformed content', () => {
  const old = structuredClone(content);
  delete old.scenarios[0].playbook;
  old.unrelated = { title: 'Preserve authored content' };
  old.scenarios[1].playbook.owner.en = 'Preserve authored owner';
  const updated = upgradeDemoPlaybooks(old);
  assert.ok(updated.scenarios[0].playbook);
  assert.equal(old.scenarios[0].playbook, undefined);
  assert.deepEqual(updated.rows, old.rows);
  assert.deepEqual(updated.scenarios.map(item => item.policy), old.scenarios.map(item => item.policy));
  assert.deepEqual(updated.unrelated, old.unrelated);
  assert.equal(updated.scenarios[1].playbook.owner.en, 'Preserve authored owner');
  assert.deepEqual(upgradeDemoPlaybooks(updated), updated);
  assert.throws(() => validateDemoSnapshot({ ...snapshot(), content: old, contentHash: contentHash(old) }), /Invalid Fabric demo playbook/);
  const malformed = structuredClone(content);
  malformed.scenarios[0].playbook.actions = 'bad';
  assert.throws(() => validateDemoSnapshot({ ...snapshot(), content: malformed, contentHash: contentHash(malformed) }), /Invalid Fabric demo playbook/);
  old.scenarios[0].id = 'unknown';
  assert.throws(() => upgradeDemoPlaybooks(old), /Unknown public demo scenario/);
});
test('public demo exposes only synthetic publications and preview cannot mutate real alerts', async () => {
  let writes = 0;
  const app = createApp({ env: {}, demoSnapshot: snapshot(), alertStore: {
    configured: false, save() { writes++; }, status: 'not_configured'
  }, logger: { error() {}, warn() {} } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const inventory = await (await fetch(`${base}/api/demo/alerts`)).json();
    assert.equal(inventory.provenance.workspaceId, demoFabric.workspaceId);
    assert.equal(inventory.provenance.synthetic, true);
    assert.ok(!JSON.stringify(inventory).includes('token-pro-gpt'));
    assert.ok(inventory.scenarios.every(item => item.replay.length === 4 && item.playbook.actions.length === 3));
    const response = await fetch(`${base}/api/demo/alerts/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'window', threshold: 2000000 })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'normal');
    assert.equal((await fetch(`${base}/api/demo/alerts`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${base}/api/azure/alerts`)).status, 401);
    assert.equal((await fetch(`${base}/api/demo/alerts?tenant=other`)).status, 400);
    assert.equal(writes, 0);
    assert.equal((await (await fetch(`${base}/healthz`)).json()).demoContent.runtimeConnection, false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
