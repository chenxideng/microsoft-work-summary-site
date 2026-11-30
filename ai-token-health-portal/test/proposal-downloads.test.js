import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createApp } from '../server.js';
import { hashPortalPassword } from '../portal-auth.js';

test('public PDF downloads require a valid explicit language and preserve each selected source', async t => {
  const app = createApp({ env: { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'fixture',
    PORTAL_LOGIN_PASSWORD_HASH: await hashPortalPassword('Proposal-fixture-password!') } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const query of ['', '?language=fr', '?language=..%2Fserver.js', '?language=en&language=zh', '?language=__proto__']) {
    assert.equal((await fetch(`${base}/api/public/proposal${query}`)).status, 400);
  }
  for (const [language, filename, tag] of [['en', 'proposal-en.pdf', 'EN'], ['zh', 'proposal-zh-Hant.pdf', 'TW'], ['zh-CN', 'proposal-zh-Hans.pdf', 'CN']]) {
    const response = await fetch(`${base}/api/public/proposal?language=${language}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/pdf/);
    assert.match(response.headers.get('content-disposition'), new RegExp(`attachment;.*${tag}-v1\\.pdf`));
    const bytes = Buffer.from(await response.arrayBuffer());
    const original = readFileSync(new URL(`../documents/proposals/${filename}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), createHash('sha256').update(original).digest('hex'));
  }
  assert.equal((await fetch(`${base}/api/demo/dashboard`)).status, 401);
});
