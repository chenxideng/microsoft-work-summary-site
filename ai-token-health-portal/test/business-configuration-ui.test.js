import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { businessConfigurationTemplate } from '../business-configuration.js';

test('configuration editor saves explicit revisions, preserves conflicts and handles unavailable storage in desktop/mobile themes', {
  skip: process.env.BUSINESS_CONFIGURATION_UI_TESTS !== '1', timeout: 60000
}, async t => {
  const html = await readFile(new URL('../configuration.html', import.meta.url));
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [theme, width] of [['light', 1280], ['dark', 390]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    let revision = 0, canEdit = true, conflict = false, unavailable = false, writes = 0;
    let document = businessConfigurationTemplate();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      const respond = (status, json) => route.fulfill({ status, json });
      if (path.endsWith('/portal/session')) return respond(200, {
        user: { permissions: canEdit ? ['configuration.view', 'configuration.edit'] : ['configuration.view'] }
      });
      if (path.endsWith('/configuration/template')) return respond(200, { persisted: false, document });
      if (path.endsWith('/configuration/history')) return respond(200, { items: revision ? [{ revision }] : [] });
      if (unavailable) return respond(503, { error: 'Fixture Fabric unavailable; no fallback.' });
      if (request.method() === 'PUT') {
        writes++;
        if (conflict) return respond(409, { error: 'Fixture revision conflict. Reload required.' });
        const body = request.postDataJSON();
        assert.equal(body.expectedRevision, revision);
        assert.equal(request.headers()['x-portal-request'], '1');
        document = body.document;
        revision++;
      }
      return revision ? respond(200, { revision, document, updatedAt: '2026-12-03T00:00:00.000Z',
        source: 'Fabric SQL Database', runtimeRead: true }) : respond(404, {
        code: 'configuration-not-created', error: 'Fixture configuration does not exist.'
      });
    });
    const load = () => page.goto(`${origin}/configuration/?scoutTheme=${theme}`);
    await load();
    await page.getByText('Fabric 尚未建立配置', { exact: false }).waitFor();
    await page.locator('#template').click();
    await page.waitForFunction(() => document.getElementById('document').value.includes('"schemaVersion"'));
    assert.equal(writes, 0);
    await page.locator('#save').click();
    await page.getByText('Saved and read back: 1', { exact: false }).waitFor();
    assert.equal(writes, 1);
    conflict = true;
    const unsaved = { ...document, usdHkdRate: 8.03 };
    await page.locator('#document').fill(JSON.stringify(unsaved));
    await page.locator('#save').click();
    await page.getByText('Fixture revision conflict. Reload required.', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await page.locator('#document').inputValue()), unsaved);
    assert.equal(await page.locator('#save').isDisabled(), true);
    conflict = false; canEdit = false;
    await load();
    await page.getByText('Fabric 修訂 / Revision 1', { exact: true }).waitFor();
    assert.equal(await page.locator('#document').getAttribute('readonly'), '');
    assert.equal(await page.locator('#save').isDisabled(), true);
    canEdit = true; unavailable = true;
    await load();
    await page.getByText('Unavailable, no fallback', { exact: false }).waitFor();
    assert.equal(await page.locator('#save').isDisabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
