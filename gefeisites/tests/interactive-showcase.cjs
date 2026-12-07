const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const base = process.env.INTERACTIVE_PREVIEW_URL || 'http://127.0.0.1:4336';
  await fs.mkdir('.gefei/interactive', { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const requestedModels = [];
    page.on('request', (request) => { if (request.url().endsWith('.glb')) requestedModels.push(request.url()); });
    await page.goto(base);
    assert.equal(requestedModels.length, 0, 'Model requests must wait until the viewer approaches the viewport');
    const viewer = page.locator('[data-model-viewer]');
    await viewer.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'ready');
    assert.ok(requestedModels[0].endsWith('template-sword.glb'));
    assert.equal(await viewer.getAttribute('data-model-running'), null);
    const canvas = page.locator('[data-model-canvas]');
    const before = await canvas.screenshot();
    await canvas.focus();
    await page.keyboard.press('ArrowRight');
    assert.notDeepEqual(await canvas.screenshot(), before, 'Keyboard rotation must change the rendered model');
    await page.locator('[data-model-zoom="in"]').click();
    const zoomed = await canvas.screenshot();
    await page.locator('[data-model-reset]').click();
    assert.notDeepEqual(await canvas.screenshot(), zoomed);
    await page.locator('[data-model-option]').nth(1).click();
    await page.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'ready');
    assert.ok(requestedModels.some((url) => url.endsWith('template-axe.glb')));
    await page.locator('[data-model-option]').nth(0).click();
    await page.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'ready');
    await page.screenshot({ path: '.gefei/interactive/desktop.png' });
    // Pointer drag uses the same production OrbitControls entry point as touch.
    const bounds = await canvas.boundingBox();
    const beforeDrag = await canvas.screenshot();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * .75, bounds.y + bounds.height * .4, { steps: 8 });
    await page.mouse.up();
    assert.notDeepEqual(await canvas.screenshot(), beforeDrag);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => document.querySelector('[data-model-viewer]').hasAttribute('data-model-running'));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => !document.querySelector('[data-model-viewer]').hasAttribute('data-model-running'));
    await viewer.scrollIntoViewIfNeeded();
    await page.locator('[data-map-location]').nth(2).click();
    assert.equal(await page.locator('[data-world-map]').getAttribute('data-selected-location'), '2');
    assert.equal(await page.locator('[data-map-detail]:visible a').getAttribute('href'), '/guides/interactive-template-demo/');
    assert.equal(await page.locator('[data-map-camera]').evaluate((node) => node.style.getPropertyValue('--map-zoom')), '1.32');
    await page.locator('[data-map-reset]').click();
    assert.equal(await page.locator('[data-map-camera]').evaluate((node) => node.style.getPropertyValue('--map-zoom')), '1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('[data-map-camera]').evaluate((node) => getComputedStyle(node).transitionDuration), '0s');
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await viewer.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `.gefei/interactive/showcase-${width}.png` });
    }
    await page.goto(`${base}/guides/interactive-template-demo/`);
    const image = page.locator('.article-image-open').first();
    await image.click();
    assert.equal(await page.locator('[data-article-lightbox]').evaluate((node) => node.open), true);
    await page.locator('[data-lightbox-zoom]').click();
    assert.equal(await page.locator('[data-lightbox-zoom]').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.match(await page.locator('[data-lightbox-caption]').textContent(), /^2 \/ 3/);
    await page.screenshot({ path: '.gefei/interactive/lightbox-mobile.png' });
    await page.keyboard.press('Escape');
    assert.equal(await image.evaluate((node) => node === document.activeElement), true);
    assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    await page.locator('[data-figure-step]').nth(1).click();
    assert.equal(await page.locator('[data-figure-panel]:visible .figure-step-description').textContent(), 'Each step accepts its own image, description and annotations.');
    await page.locator('[data-figure-panel]:visible summary').click();
    assert.equal(await page.locator('[data-figure-panel]:visible details').getAttribute('open'), '');
    await page.screenshot({ path: '.gefei/interactive/annotation-mobile.png' });
    await page.locator('header details.lg\\:hidden > summary').click();
    assert.ok(await page.locator('header details[open]').count());
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('header button').first().evaluate((button) => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    assert.ok(await page.locator('.interaction-pulse').count());
    assert.deepEqual(errors, []);
    await page.close();

    const failed = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await failed.route('**/*.glb', (route) => route.fulfill({ status: 503, body: 'Unavailable' }));
    await failed.goto(base);
    await failed.locator('[data-model-viewer]').scrollIntoViewIfNeeded();
    await failed.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'error');
    assert.equal(await failed.locator('[data-model-poster]').evaluate((node) => node.complete && node.naturalWidth > 0), true);
    await failed.unroute('**/*.glb');
    await failed.locator('[data-model-retry]').click();
    await failed.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'ready');
    await failed.close();

    const fallback = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await fallback.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (kind.includes('webgl')) return null;
        return original.call(this, kind, ...args);
      };
    });
    await fallback.goto(base);
    await fallback.locator('[data-model-viewer]').scrollIntoViewIfNeeded();
    await fallback.waitForFunction(() => document.querySelector('[data-model-viewer]').dataset.modelState === 'unavailable');
    await fallback.locator('[data-model-option]').nth(1).tap();
    assert.match(await fallback.locator('[data-model-poster]').getAttribute('src'), /template-axe/);
    assert.equal(await fallback.locator('[data-model-spin]').isDisabled(), true);
    await fallback.locator('[data-map-location]').nth(1).tap();
    assert.equal(await fallback.locator('[data-world-map]').getAttribute('data-selected-location'), '1');
    await fallback.close();
    console.log('Passed GLB loading, keyboard/pointer rotation, zoom/reset, model switching, lazy loading, offscreen pause, map selection, article lightbox, steps, annotations, navigation, reduced motion, responsive layout, retry and WebGL fallback.');
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
