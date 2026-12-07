const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ headless:true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath:process.env.BROWSER_EXECUTABLE } : {}) });
  const base = process.env.SCENE_PREVIEW_URL || 'http://127.0.0.1:4340';
  await fs.mkdir('.gefei/scene', { recursive:true });
  try {
    const page = await browser.newPage({ viewport:{ width:1440, height:1000 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    const art = page.locator('.scene-art');
    await page.waitForFunction(() => document.querySelector('.scene-art').hasAttribute('data-motion-running'));
    const bounds = await art.boundingBox();
    await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + bounds.height * .3);
    await page.waitForFunction(() => Number(document.querySelector('.scene-art').style.getPropertyValue('--depth-x')) > .2);
    assert.notEqual(await page.locator('.scene-window').evaluate((node) => getComputedStyle(node).transform), 'none');
    await page.screenshot({ path:'.gefei/scene/desktop.png' });
    await page.mouse.move(2, 2);
    await page.waitForFunction(() => document.querySelector('.scene-art').style.getPropertyValue('--depth-x') === '0');
    const card = page.locator('[data-home-start-card]').first();
    await card.scrollIntoViewIfNeeded();
    const cardBounds = await card.boundingBox();
    await page.mouse.move(cardBounds.x + cardBounds.width * .75, cardBounds.y + cardBounds.height * .4);
    await page.waitForFunction(() => Number(document.querySelector('[data-home-start-card]').style.getPropertyValue('--depth-x')) > .2);
    assert.ok(await card.getAttribute('href'));
    assert.equal(await art.getAttribute('data-motion-running'), null);
    await page.screenshot({ path:'.gefei/scene/cards.png' });
    await page.emulateMedia({ reducedMotion:'reduce' });
    assert.equal(await card.evaluate((node) => getComputedStyle(node).transform), 'none');
    await art.scrollIntoViewIfNeeded();
    assert.equal(await art.getAttribute('data-motion-running'), null);
    assert.equal(await page.locator('.scene-emblem img').evaluate((node) => getComputedStyle(node).animationName), 'none');
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height:900 });
      await page.goto(base);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path:`.gefei/scene/reduced-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await page.close();
    const mobile = await browser.newPage({ viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true });
    await mobile.goto(base);
    const mobileArt = mobile.locator('.scene-art');
    await mobileArt.dispatchEvent('pointermove', { clientX:300, clientY:500, pointerType:'touch' });
    assert.ok(['', '0'].includes(await mobileArt.evaluate((node) => node.style.getPropertyValue('--depth-x'))));
    await mobile.screenshot({ path:'.gefei/scene/mobile.png' });
    await mobile.close();
    console.log('Passed scene tilt, card tilt, pointer reset, offscreen pause, reduced motion, touch fallback and responsive checks.');
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
