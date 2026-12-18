import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { mapPoint, planFrontier } from './frontier-route.mjs';
import { BUILDINGS } from '../js/rules.js';

const root = resolve(process.argv[2] ?? '.');
const proofs = resolve(process.env.SETTLEMENT_PROOF ?? '.proof');
await mkdir(proofs, { recursive: true });
const identity = await readFile(join(root, 'starhermit-files.json'));
const files = JSON.parse(identity).files;
for (const [name, expected] of Object.entries(files)) {
  const data = await readFile(join(root, name));
  assert.equal(data.byteLength, expected.size, name);
  assert.equal(createHash('sha256').update(data).digest('hex'), expected.sha256, name);
}
console.log('Verified package', createHash('sha256').update(identity).digest('hex'));
const engine = 'https://engine.starhermit.com/engine/1.72.0/';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.opus': 'audio/opus',
  '.woff2': 'font/woff2', '.ktx2': 'image/ktx2' };
const contentType = path => types[extname(path)] ?? 'application/octet-stream';
const server = createServer(async (request, response) => {
  const name = new URL(request.url, 'http://guest').pathname.slice(1) || 'index.html';
  if (name !== 'starhermit-files.json' && !Object.hasOwn(files, name)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': contentType(name) }).end(await readFile(join(root, name)));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + '/?webgl2=1&quality=quantum';
const { content, moves, house } = planFrontier();
const names = { house: 'House', well: 'Well', watch: 'Watch Post', granary: 'Granary' };
const failures = [];
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, timeout: 45000, args: [
    '--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--use-angle=swiftshader',
  ] });
  console.log('Chromium started');
  for (const mobile of [false, true]) {
    const name = mobile ? 'phone' : 'desktop';
    if (process.env.SETTLEMENT_VIEW && process.env.SETTLEMENT_VIEW !== name) continue;
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1024, height: 640 };
    const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile,
      locale: 'en-US', reducedMotion: 'reduce' });
    await context.route(engine + '**', async route => {
      const path = new URL(route.request().url()).pathname.slice(new URL(engine).pathname.length);
      assert.match(path, /^[\w./-]+$/);
      assert.ok(!path.split('/').some(part => part.startsWith('.')));
      await route.fulfill({ body: await readFile(resolve(process.env.STARHERMIT_WEB_RELEASE, path)),
        contentType: contentType(path), headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => {
      const address = new URL(request.url());
      if (address.origin === new URL(url).origin || request.url().startsWith(engine)) {
        console.error(`${name}: request failed for ${address.pathname}: ${request.failure()?.errorText}`);
      }
    });
    const tap = async (x, y) => {
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y, { delay: 60 });
      await page.waitForTimeout(220);
    };
    const press = async (label, selectTool = false) => {
      const button = page.getByRole('button', { name: label, exact: typeof label === 'string' }).first();
      await button.waitFor({ timeout: 65000 });
      let point;
      for (let attempt = 0; attempt < 40; attempt++) {
        const box = await button.boundingBox();
        if (box) {
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          if (x > 0 && x < viewport.width && y > 0 && y < viewport.height) { point = [x, y]; break; }
        }
        await page.waitForTimeout(500);
      }
      assert.ok(point, `No visible center for ${String(label)}`);
      await tap(...point);
      if (selectTool) await button.and(page.locator('[aria-pressed="true"]')).waitFor({ timeout: 45000 });
      console.log(`${name}: pressed ${String(label)}`);
    };
    const shown = label => page.getByText(label, { exact: typeof label === 'string' }).first().waitFor({ timeout: 75000 });
    const navigate = async (label, next) => {
      const target = page.getByRole('button', { name: next, exact: typeof next === 'string' }).first();
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await target.isVisible()) return;
        await press(label);
        if (await target.waitFor({ timeout: 12000 }).then(() => true, () => false)) return;
      }
      await target.waitFor({ timeout: 30000 });
    };
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await navigate('Practice', 'Start Frontier Charter');
      await navigate('Start Frontier Charter', /^Village Hall → Road/);
      await shown('Day 0 / 56');
      await page.getByRole('button', { name: 'Resume time', exact: true }).waitFor({ timeout: 30000 });
      await navigate(/^Village Hall → Road/, /^Road → House/);
      await navigate(/^Road → House/, 'Resume time ▶');
      let coins = content.start.coins;
      coins -= BUILDINGS.road.cost.coins + BUILDINGS.house.cost.coins;
      await shown(`🪙 ${coins}`);
      for (const [tool, tile] of moves) {
        await press(new RegExp('^' + names[tool] + ' \\('), true);
        await tap(...mapPoint(content, tile, viewport.width, viewport.height));
        coins -= BUILDINGS[tool].cost.coins;
        await shown(`🪙 ${coins}`);
      }
      await press(/^Inspect,/, true);
      await tap(...mapPoint(content, house, viewport.width, viewport.height));
      await shown(`Tile ${house.join(',')}`);
      await shown(/✅ Patrol/);
      await press('Garden');
      await shown('Garden');
      await page.getByRole('button', { name: 'Garden', exact: true }).waitFor({ state: 'hidden', timeout: 20000 });
      await shown(/Children:/);
      assert.deepEqual(errors, []);
      await writeFile(join(proofs, name + '-frontier.txt'), await page.locator('body').ariaSnapshot({ timeout: 12000 }));
      console.log(name + ': entered Frontier, built real services and added a backyard garden');
      await page.screenshot({ path: join(proofs, name + '-frontier.png'), timeout: 10000 })
        .catch(error => console.log(`${name}: optional capture unavailable (${error.name})`));
    } catch (error) {
      console.error(`${name}: ${error.message}`, errors);
      console.error(`${name}:`, await page.locator('body').ariaSnapshot({ timeout: 5000 }).catch(() => 'browser page unavailable'));
      await page.screenshot({ path: join(proofs, name + '-frontier-failure.png'), timeout: 10000 }).catch(() => {});
      failures.push(`${name}: ${error.message}`);
    } finally { await context.close(); }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  server.close();
}
