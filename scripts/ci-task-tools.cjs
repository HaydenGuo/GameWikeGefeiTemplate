const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Original CI-only diagram. The trail crosses the river at (75%, 65%).
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
  <rect width="800" height="480" fill="#173637"/>
  <path fill="#28544a" d="M0 70 Q180 180 320 80 T800 130 V480 H0Z"/>
  <path fill="#397060" d="M0 390 Q150 220 350 320 T800 290 V480 H0Z"/>
  <g fill="none" stroke-linecap="round">
    <path stroke="#72c8d5" stroke-width="46" d="M450 -20 C420 135 630 160 600 312 S520 445 550 500"/>
    <path stroke="#fff2c4" stroke-dasharray="12 16" stroke-width="9" d="M200 144 Q230 290 400 235 T600 312 L750 410"/>
    <path stroke="#b97843" stroke-width="42" d="M550 301 L650 323"/>
    <path stroke="#ffe0a3" stroke-width="26" d="M550 301 L650 323"/>
  </g>
  <path fill="#a3c3a4" d="M38 126 L90 42 L142 126Z M120 100 L166 20 L210 100Z M620 150 L686 40 L752 150Z"/>
  <circle cx="200" cy="144" r="47" fill="#d7bb78"/>
</svg>`;

const fixtures = `

import CiRecipe from '~/components/mdx/RecipeCalculator.astro'
import CiChecklist from '~/components/mdx/TaskChecklist.astro'
import CiAtlas from '~/components/mdx/AtlasMap.astro'
import CiCompare from '~/components/mdx/LoadoutCompare.astro'

<CiRecipe title="Bridge supplies" locale="en" yieldPerBatch={2} initialTarget={5}
  ingredients={[{ name: 'Wood', amount: 3, unit: 'logs' }, { name: 'Resin', amount: 1 }]} />

<CiChecklist title="Trail preparation" locale="en" storageKey="ci-trail-v1"
  items={[{ id: 'wood', label: 'Gather wood' }, { id: 'rope', label: 'Pack rope' }]} />

<CiAtlas id="ci-trail" title="River trail" image="/images/ci-river-trail.svg" alt="A trail leads southeast from camp across the river."
  points={[
    { id: 'camp', name: 'Camp', x: 25, y: 30, description: 'Start below the ridge.' },
    { id: 'bridge', name: 'Bridge', x: 75, y: 65, description: 'Cross to the east bank.' }
  ]} />

<CiCompare id="ci-gear" title="Trail equipment" labels={{ missing: 'Unknown' }}
  loadouts={[
    { id: 'guard', name: 'Guard', gear: { Weapon: 'Sword', Armor: 'Plate' } },
    { id: 'scout', name: 'Scout', gear: { Weapon: 'Bow', Armor: 'Leather' } },
    { id: 'mage', name: 'Mage', gear: { Weapon: 'Staff' } }
  ]} />
`;

function appendFixtures(file) {
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /ci-trail-v1|id="ci-gear"/, 'Duplicate task tools fixture');
  const dir = path.resolve(__dirname, '../public/images');
  fs.mkdirSync(dir, { recursive: true });
  const image = path.join(dir, 'ci-river-trail.svg');
  if (fs.existsSync(image)) assert.equal(fs.readFileSync(image, 'utf8'), svg, 'Unexpected existing CI map');
  else fs.writeFileSync(image, svg, { flag: 'wx' });
  fs.appendFileSync(file, fixtures);
}

async function checkAtlas(root, page, shot) {
  const image = root.locator('img');
  await image.scrollIntoViewIfNeeded();
  const size = await image.evaluate(async img => {
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  });
  assert.deepEqual(size, [800, 480], 'Map must decode at its intrinsic size');
  assert.equal(await root.locator('ol li:visible').count(), 2);
  const rect = await image.boundingBox();
  assert.ok(rect && rect.width > 0 && rect.height > 0);
  for (const [id, x, y] of [['camp', .25, .30], ['bridge', .75, .65]]) {
    const pin = root.locator(`a[href="#ci-trail-${id}"]`);
    const box = await pin.boundingBox();
    assert.ok(box && Math.abs(box.x + box.width / 2 - rect.x - rect.width * x) < 2 &&
      Math.abs(box.y + box.height / 2 - rect.y - rect.height * y) < 2, `Misplaced ${id} pin`);
  }
  const entry = root.locator('#ci-trail-bridge');
  assert.equal(await entry.locator('p').innerText(), 'Cross to the east bank.');
  await root.locator('a[href="#ci-trail-bridge"]').click();
  await page.waitForURL('**#ci-trail-bridge');
  assert.ok(await entry.evaluate(el => el.matches(':target')));
  await shot(root, 'atlas');
  await entry.locator('a').click();
  await page.waitForURL('**#ci-trail');
}

async function checkRecipe(root, js, shot) {
  const input = root.locator('input');
  const totals = () => root.locator('[data-batches], [data-output], [data-amount]').allInnerTexts();
  assert.equal(await input.isEnabled(), js);
  assert.deepEqual(await totals(), ['3', '6', '9', '3']);
  if (js) {
    await input.fill('0');
    assert.ok(await root.locator('[data-error]').isVisible());
    assert.deepEqual(await totals(), ['—', '—', '—', '—']);
    await input.fill('7');
    assert.equal(await input.getAttribute('aria-invalid'), 'false');
    assert.ok(await root.locator('[data-error]').isHidden());
    assert.deepEqual(await totals(), ['4', '8', '12', '4']);
  }
  await shot(root, 'recipe');
}

async function checkGear(root, js, shot) {
  const controls = root.locator('[data-controls]');
  assert.equal(await controls.isVisible(), js);
  const all = [['Slot', 'Guard', 'Scout', 'Mage'], ['Weapon', 'Sword', 'Bow', 'Staff'], ['Armor', 'Plate', 'Leather', 'Unknown']];
  async function verify(...columns) {
    const actual = await root.locator('tr').evaluateAll(rows => rows.map(row =>
      Array.from(row.cells).filter(cell => cell.getClientRects().length).map(cell => cell.innerText.trim())));
    assert.deepEqual(actual, all.map(row => [row[0], ...columns.map(i => row[i])]));
  }
  if (js) {
    await verify(1, 2);
    const selects = controls.locator('select');
    await selects.first().selectOption('mage');
    await verify(3, 2);
    await selects.last().selectOption('guard');
    await verify(3, 1);
    await shot(root, 'loadout');
    await controls.locator('button').click();
  } else {
    await shot(root, 'loadout');
  }
  await verify(1, 2, 3);
  const matrix = root.locator('[role="region"]');
  assert.ok(await matrix.evaluate(el => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  }), 'Full comparison must scroll inside the table at 390px');
  if (js) {
    await controls.locator('button').click();
    await verify(3, 1);
  }
}

async function checkList(root, page, js, shot) {
  const box = root.locator('input[value="wood"]');
  const count = root.locator('[data-count]');
  assert.equal(await root.locator('[data-controls]').isVisible(), js);
  assert.equal(await root.locator('input:visible').count(), 2);
  await box.check();
  assert.ok(await box.isChecked());
  if (js) {
    assert.equal(await count.innerText(), '1');
    await page.reload();
    assert.ok(await box.isChecked(), 'Checklist did not persist');
    assert.equal(await count.innerText(), '1');
    assert.equal(await root.locator('progress').getAttribute('value'), '1');
  }
  await shot(root, 'checklist');
  if (js) {
    await root.locator('button').click();
    assert.equal(await count.innerText(), '0');
    await page.reload();
    assert.equal(await box.isChecked(), false, 'Reset did not persist');
    assert.ok(await root.locator('button').isDisabled());
  }
}

// Caller supplies one article URL per preview. Each mode gets isolated storage.
async function checkTools(browser, url, out) {
  fs.mkdirSync(out, { recursive: true });
  const port = new URL(url).port || new URL(url).hostname;
  for (const js of [false, true]) {
    const prefix = `tools-${port}-390-${js ? 'js' : 'no-js'}`;
    const page = await browser.newPage({ javaScriptEnabled: js, viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const watchdog = setTimeout(() => { console.error(`${prefix}: task check exceeded 60s`,page.url()); void page.close(); }, 60000);
    const shot = async (root, name) => {
      assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `${name} overflows`);
      // Capture document coordinates: an anchored tall map need not fit the viewport.
      const bounds = () => root.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height };
      });
      console.log(prefix, name, 'capture'); await root.evaluate(el => Promise.all([...el.querySelectorAll('img')].map(img => {
        img.loading = 'eager'; return img.decode();
      })));
      const clip = await bounds();
      assert.ok(clip.width > 0 && clip.height > 0, `${name} missing`);
      await page.screenshot({ path: path.join(out, `${prefix}-${name}.png`), clip, fullPage: true, animations: 'disabled' });
      assert.deepEqual(await bounds(), clip, `${name} changed bounds during capture`);
    };
    try {
      const response = await page.goto(url);
      assert.equal(response?.status(), 200, url);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page overflows');
      await page.evaluate(() => document.documentElement.style.setProperty('scroll-behavior', 'auto', 'important'));
      await checkRecipe(page.locator('[data-recipe-calculator][aria-label="Bridge supplies"]'), js, shot);
      await checkGear(page.locator('#ci-gear'), js, shot);
      await checkAtlas(page.locator('[data-atlas-map][aria-label="River trail"]'), page, shot);
      await checkList(page.locator('[data-task-checklist][data-key="ci-trail-v1"]'), page, js, shot);
      console.log(`${prefix} passed`, url);
    } catch (error) {
      await page.screenshot({ path: path.join(out, `${prefix}-failure.png`) }).catch(() => {});
      throw new Error(`${prefix} failed at ${url}: ${error.message}`, { cause: error });
    } finally {
      clearTimeout(watchdog); await page.close();
    }
  }
}

module.exports = { appendFixtures, checkTools };
