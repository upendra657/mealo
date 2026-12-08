/**
 * A dev server never installs the production service worker, so the SQLite
 * tests alone cannot prove the built app works offline. Exercise both builds
 * through their UI, in disposable browsers with no real records or keys.
 *
 * npm run build && npm run build:demo && npm run test:offline
 * Pass one output directory to check just that build.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preview } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push('dist', 'dist-demo');
let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (!condition) throw new Error(`${name}${detail ? `: ${detail}` : ''}`);
  passed++;
  console.log(`  ok   ${name}`);
}

// Use the same local-or-global Playwright installation as scripts/e2e/run.mjs.
async function loadChromium() {
  const require = createRequire(import.meta.url);
  const candidates = [];
  try { candidates.push(require.resolve('playwright')); } catch { /* not local */ }
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    candidates.push(`${globalRoot}/playwright/index.js`);
  } catch { /* no global npm */ }
  for (const path of candidates) {
    try {
      const mod = await import(pathToFileURL(path).href);
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (chromium) return chromium;
    } catch { /* try the next installation */ }
  }
  throw new Error('Playwright is required, as for test:e2e. Install it locally or with npm i -g playwright.');
}

async function openDatabase(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => /Storage, keys, food table|The database would not open/.test(document.body.innerText));
  if ((await page.locator('body').innerText()).includes('The database would not open')) {
    throw new Error(await page.locator('body').innerText());
  }
  await page.getByRole('button', { name: /^Dev/ }).click();
  await page.waitForFunction(() => /v\d+ · built|The database would not open/.test(document.body.innerText));
  const text = await page.locator('body').innerText();
  if (text.includes('The database would not open')) throw new Error(text);
  check('database opens on disk', /v\d+ · built/.test(text) && !text.includes('Not kept on disk'), text);
  check('isolation headers survive navigation', await page.evaluate(() => crossOriginIsolated));
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Weight', exact: true }).click();
}

async function expectWeight(page, value) {
  await page.waitForFunction((v) => [...document.querySelectorAll('.wcard')]
    .some((card) => /Today/.test(card.innerText) && card.innerText.includes(`${v}kg`)), value);
  check(`today's saved weight is ${value} kg`, true);
}

async function saveWeight(page, value) {
  await page.getByRole('button', { name: /^(Add|Update) weight/ }).click();
  await page.getByTitle('Type it instead').click();
  const input = page.getByRole('textbox', { name: 'Weight in kilograms' });
  await input.fill(value);
  await input.press('Enter');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.wsheet').waitFor({ state: 'detached' });
  await expectWeight(page, value);
}

let browser;
try {
  const chromium = await loadChromium();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const build of builds) {
    console.log(`\nOffline startup: ${build}`);
    let server;
    let context;
    let page;
    const warnings = [];
    try {
      if (!existsSync(resolve(root, build, 'sw.js'))) throw new Error(`Build ${build} first; sw.js is missing.`);
      server = await preview({
        root,
        configFile: resolve(root, 'vite.config.ts'),
        build: { outDir: resolve(root, build) },
        preview: { host: '127.0.0.1', port: 0, open: false },
        logLevel: 'error',
      });
      const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
      context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      context.on('console', (message) => {
        if (message.type() === 'warning' || message.type() === 'error') warnings.push(message.text());
      });
      context.on('page', p => p.on('pageerror', e => warnings.push(`Page error: ${e.message}`)));
      context.setDefaultTimeout(20_000);
      page = await context.newPage();
      await openDatabase(page, url);
      await saveWeight(page, '70.12');
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
      check('production service worker has installed and controls the page', true);

      // Clear the ordinary HTTP cache and close the tab: neither a warm module
      // nor its running database worker may hide a missing precache dependency.
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.clearBrowserCache');
      await cdp.detach();
      await context.setOffline(true);
      await server.close();
      server = null;
      await page.close();
      page = await context.newPage();
      await openDatabase(page, url);
      check('the reopened app has no network connection', await page.evaluate(() => !navigator.onLine));
      await expectWeight(page, '70.12');

      // Loading a shell is insufficient: a new offline write must survive a
      // second database-worker startup as well as an existing row surviving.
      await saveWeight(page, '70.34');
      await page.close();
      page = await context.newPage();
      await openDatabase(page, url);
      await expectWeight(page, '70.34');

      const cached = await page.evaluate(async () => {
        const requests = await Promise.all((await caches.keys()).map(async (key) => (await caches.open(key)).keys()));
        return requests.flat().map((request) => {
          const url = new URL(request.url);
          url.searchParams.delete('__WB_REVISION__');
          return url.pathname + url.search;
        });
      });
      check('SQLite loader, WASM and OPFS proxy are available offline',
        ['index.mjs', 'sqlite3.wasm', 'sqlite3-opfs-async-proxy.js',
          'sqlite3-opfs-async-proxy.js?vfs=opfs', 'sqlite3-opfs-async-proxy.js?vfs=opfs-wl']
          .every((name) => cached.includes(`/sqlite-wasm/${name}`)));
      check('optional sample dishes are not downloaded into the offline cache', !cached.includes('/lists/sample-veg.json'));
    } catch (e) {
      failed++;
      console.error(`  FAIL ${build}: ${e instanceof Error ? e.message : String(e)}`);
      if (page && !page.isClosed()) {
        const detail = await page.evaluate(() => ({ url: location.href, title: document.title, body: document.body?.innerText.slice(0, 1200), html: document.documentElement.outerHTML.slice(0, 1200) })).catch(() => null);
        console.error(`  FAIL page details: ${JSON.stringify(detail)}`);
      }
      for (const warning of warnings) console.error(`  FAIL browser detail: ${warning}`);
    } finally {
      await context?.close();
      await server?.close();
    }
  }
} catch (e) {
  failed++;
  console.error(`  FAIL ${e instanceof Error ? e.message : String(e)}`);
} finally {
  await browser?.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
