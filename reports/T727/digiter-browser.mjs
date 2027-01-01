import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApp } from '../../packages/framework/src/http/app.ts';

const { chromium } = createRequire(import.meta.url)('C:/workspace/node_modules/.pnpm/playwright@1.66.1/node_modules/playwright');
const app = await createApp({ env: { LOG_LEVEL: 'silent' }, name: 'digiter', version: '2.0.11', webDist: resolve('apps/digiter/dist/web') });
app.get('/api/auth/me', async (_req, reply) => reply.code(401).send({ error: 'unauthenticated' }));
const url = await app.listen({ host: '127.0.0.1', port: 0 });
let browser;
const results = [];
try {
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  await mkdir('reports/T727/digiter-browser', { recursive: true });
  for (const width of [1440, 375]) for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(t => { localStorage.setItem('cx.ui.preferences', JSON.stringify({ mode: t, palette: 'silver', density: 'default' })); }, theme);
    await page.goto(url + '/login', { waitUntil: 'networkidle' });
    await page.locator('input[type="password"]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('input[type="password"]').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `reports/T727/digiter-browser/${width}-${theme}.png`, fullPage: true });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('input[type="password"]').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
    results.push({ width, theme, login: true, reload: true, overflow: false, pageErrors: 0 });
    await page.close();
  }
  await writeFile('reports/T727/digiter-browser.json', JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results));
} finally {
  await browser?.close();
  await app.close();
}
