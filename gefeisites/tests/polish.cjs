const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  const output = '.gefei/polish';
  await fs.mkdir(output, { recursive: true });
  try {
    for (const width of [1440, 768, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.route('**/api/game-deals?**', (route) => route.fulfill({ status: 503, body: '{}' }));
        await page.goto('http://127.0.0.1:4336/');
        await page.waitForFunction(() => document.querySelector('.home-steam-grid').getAttribute('aria-busy') === 'false');
        assert.equal(await page.locator('.home-steam-grid').isVisible(), false);
        assert.equal(await page.locator('[data-home-steam-status]').isVisible(), true);
        assert.equal(await page.locator('.game-art-cover-title').count(), 0);
        const explore = await page.locator('.home-explore-card--single').evaluate((element) => ({
          height: element.getBoundingClientRect().height, display: getComputedStyle(element).display,
          imageHeight: element.querySelector('img').getBoundingClientRect().height,
        }));
        assert.ok(explore.imageHeight <= (width >= 768 ? 400 : 240));
        if (width >= 768) assert.equal(explore.display, 'grid');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.evaluate(() => Promise.all([...document.images].filter((image) => !image.src.includes('ytimg.com')).map((image) => {
          image.loading = 'eager';
          return image.decode();
        })));
        await page.screenshot({ path: `${output}/home-${width}.png`, fullPage: true });
        await page.locator('#theme-toggle').click();
        assert.equal(await page.locator('html').evaluate((element) => element.classList.contains('dark')), true);
        await page.screenshot({ path: `${output}/dark-${width}.png`, fullPage: true });
        await page.goto('http://127.0.0.1:4336/guides/beginner-guide/');
        assert.equal(await page.locator('article > .prose p').first().evaluate((element) => getComputedStyle(element).textAlign), 'left');
        const link = page.locator('[data-toc-link]').first();
        assert.equal((await link.textContent()).trim(), 'Pick Your Starting Class');
        assert.match(await link.getAttribute('title'), /Step 1:/);
        assert.match(await page.locator('article h2').first().textContent(), /Step 1:/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: `${output}/article-${width}.png`, fullPage: true });
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
    for (const [label, body, visible] of [
      ['empty', { steam: null, offers: [] }, false],
      ['success', { steam: { currentPlayers: 123, dailyPeak: 234, price: 20, formattedPrice: '$20', rank: 5 }, offers: [{ price: 15, actionUrl: 'https://store.steampowered.com/' }] }, true],
    ]) {
      const page = await browser.newPage();
      try {
        await page.route('**/api/game-deals?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }));
        await page.goto('http://127.0.0.1:4336/');
        await page.waitForFunction(() => document.querySelector('.home-steam-grid').getAttribute('aria-busy') === 'false');
        assert.equal(await page.locator('.home-steam-grid').isVisible(), visible, label);
        assert.equal(await page.locator('[data-home-steam-status]').isVisible(), !visible, label);
        assert.equal(await page.locator('[data-home-steam-deal-card]').isVisible(), visible, label);
      } finally { await page.close(); }
    }
    console.log('Passed UI polish checks at 1440, 768 and 390px, dark mode, failed/empty/successful Steam data, cover titles, Explore and article TOC.');
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
