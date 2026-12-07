const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { PNG } = require(process.env.PNG_MODULE || 'pngjs');
  const pixelmatchModule = require(process.env.PIXELMATCH_MODULE || 'pixelmatch');
  const pixelmatch = pixelmatchModule.default || pixelmatchModule;
  const browser = await chromium.launch({ headless: true, args: ['--disable-gpu', '--force-color-profile=srgb'], ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  const output = path.resolve('.gefei/parity');
  await fs.mkdir(output, { recursive: true });
  const cases = [];
  const thumbnails = new Map();
  try {
    for (const width of [1440, 390]) {
      for (const route of ['/', '/guides/', '/guides/beginner-guide/']) {
        const shots = [];
        for (const [label, port] of [['original', 4337], ['migrated', 4336]]) {
          const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
          try {
            const fixedTime = new Date('2026-12-06T00:00:00Z');
            await page.clock.install({ time: fixedTime });
            await page.clock.pauseAt(fixedTime);
            await page.addInitScript(() => { localStorage.setItem('theme', 'light'); });
            // Compare the same static fallback for GPU content. The separate
            // interactive-showcase test covers real GLB rendering and controls.
            await page.addInitScript(() => {
              const original = HTMLCanvasElement.prototype.getContext;
              HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
                if (kind.includes('webgl')) return null;
                return original.call(this, kind, ...args);
              };
            });
            await page.route('https://i.ytimg.com/**', async (route) => {
              const url = route.request().url();
              if (!thumbnails.has(url)) {
                const response = await route.fetch();
                thumbnails.set(url, { body: await response.body(), contentType: response.headers()['content-type'] });
              }
              await route.fulfill(thumbnails.get(url));
            });
            await page.route('**/api/**', (request) => request.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }));
            await page.goto(`http://127.0.0.1:${port}${route}`);
            await page.evaluate(() => Promise.all([...document.images].map((image) => { image.loading = 'eager'; return image.decode().catch(() => {}); })));
            await page.evaluate(() => document.fonts.ready);
            await page.waitForLoadState('networkidle');
            await page.waitForFunction(() => document.querySelector('[data-home-steam-app-id] dl')?.getAttribute('aria-busy') !== 'true');
            await page.clock.runFor(200);
            const filename = `${route.replaceAll('/', '_')}-${width}-${label}.png`;
            const bytes = await page.screenshot({ path: path.join(output, filename), fullPage: true, animations: 'disabled' });
            shots.push(PNG.sync.read(bytes));
          } finally { await page.close(); }
        }
        assert.equal(shots[0].width, shots[1].width);
        assert.equal(shots[0].height, shots[1].height);
        let changed = 0;
        for (let index = 0; index < shots[0].data.length; index += 4) {
          if (!shots[0].data.subarray(index, index + 4).equals(shots[1].data.subarray(index, index + 4))) changed++;
        }
        const visibleDifferences = pixelmatch(shots[0].data, shots[1].data, null, shots[0].width, shots[0].height, { threshold: 0.1 });
        cases.push({ route, width, rawChangedPixels: changed, visibleDifferences, threshold: 0.1, totalPixels: shots[0].width * shots[0].height });
        console.log(JSON.stringify(cases.at(-1)));
        assert.equal(visibleDifferences, 0, `Visual difference on ${route} at ${width}px`);
      }
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    try {
      await page.goto('http://127.0.0.1:4336/');
      await page.locator('#theme-toggle').click();
      assert.ok(await page.locator('html').evaluate((html) => html.classList.contains('dark')));
      await page.locator('#theme-toggle').click();
      assert.ok(await page.locator('html').evaluate((html) => html.classList.contains('black')));
      await page.locator('#search-trigger').click();
      await page.locator('.pagefind-ui__search-input').fill('forging');
      await page.locator('.pagefind-ui__result-link').first().waitFor();
      await page.keyboard.press('Escape');
      await page.goto('http://127.0.0.1:4336/guides/beginner-guide/');
      assert.ok(await page.locator('[data-toc-link]').count() > 0);
    } finally { await page.close(); }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ passed: true, cases }, null, 2) + '\n');
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
