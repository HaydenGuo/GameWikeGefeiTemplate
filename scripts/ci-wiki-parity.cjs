const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);

const out = '.gefei/parity';
const previews = [['original', 4337], ['migrated', 4336]];
const origin = port => `http://127.0.0.1:${port}`;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
fs.mkdirSync(out, { recursive: true });

async function ready(port) {
  for (let i = 0; i < 100; i++) {
    const response = await fetch(origin(port), { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (response) {
      await response.body.cancel();
      assert.equal(response.status, 200, `Preview ${port}`);
      return;
    }
    await sleep(200);
  }
  throw new Error(`Preview ${port} not ready`);
}

async function checkPage(page, url, expected) {
  const response = await page.goto(url);
  assert.equal(response.status(), 200, url);
  assert.equal(await page.locator('html').getAttribute('data-wiki-design'), expected, url);
  const health = await page.evaluate(async () => {
    const failed = [];
    await Promise.all([...document.images].map(async img => {
      if (img.matches('[data-lightbox-image]:not([src])') && !img.currentSrc && !img.hasAttribute('srcset')) return;
      img.loading = 'eager';
      try { await img.decode(); } catch { failed.push(img.currentSrc || img.src || img.outerHTML); }
    }));
    await document.fonts.ready;
    for (const label of document.querySelectorAll('.wiki-routes a > span, .wiki-routes small')) {
      const range = document.createRange();
      range.selectNodeContents(label);
      if (range.getClientRects().length > 1) failed.push(`Broken route label: ${label.textContent}`);
    }
    return { failed, overflow: document.documentElement.scrollWidth > innerWidth };
  });
  console.log(url, page.viewportSize(), health);
  assert.deepEqual(health, { failed: [], overflow: false }, url);
}

async function interact(page, base, post, searchTerm) {
  await page.goto(base);
  const modeOf = () => page.locator('html').evaluate(h =>
    h.classList.contains('black') ? 'black' : h.classList.contains('dark') ? 'dark' : 'light');
  const seen = new Set([await modeOf()]);
  for (let i = 0; i < 3; i++) {
    await page.locator('#theme-toggle').click();
    seen.add(await modeOf());
  }
  assert.ok(seen.has('dark') && seen.has('black'), `Missing theme modes: ${[...seen].join(',')}`);
  await page.locator('#search-trigger').click();
  await page.locator('.pagefind-ui__search-input').fill(searchTerm);
  const result = await page.locator('.pagefind-ui__result-link').first().getAttribute('href');
  assert.ok(result);
  await page.keyboard.press('Escape');
  await page.goto(base + post);
  const toc = await page.locator('[data-toc-link]').count();
  assert.ok(toc > 0);
  return { themes: ['dark', 'black'], result: new URL(result, base).pathname, toc };
}

async function checkIndex(browser, url, javaScriptEnabled, expected) {
  const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 390, height: 900 } });
  const mode = javaScriptEnabled ? 'filtered' : 'no-js';
  try {
    await checkPage(page, url, expected);
    const root = page.locator('#ci-field-index');
    await root.waitFor();
    const controls = root.locator('[data-field-controls]');
    const group = root.locator('[data-field-filter="group"]');
    const condition = root.locator('[data-field-filter="condition"]');
    async function verify(ids) {
      const visible = root.locator('[data-field-entry]:visible');
      assert.deepEqual(await visible.evaluateAll(nodes => nodes.map(n => n.id)), ids.map(id => `ci-field-index--${id}`));
      assert.equal(await root.locator('[data-field-count]').innerText(), `${ids.length} / 3`);
    }
    const all = ['volley', 'rings', 'frost'];
    await verify(all);
    assert.equal(await controls.count(), 1);
    assert.equal(await controls.isVisible(), javaScriptEnabled);
    if (javaScriptEnabled) {
      await group.selectOption('Dodge');
      await verify(['volley', 'rings']);
      await condition.selectOption('Enrage');
      await verify(['rings']);
      await root.screenshot({ path: `${out}/index-${mode}.png` });
      await group.selectOption('Prepare');
      await condition.selectOption('Opening');
      await verify([]);
      assert.ok(await root.locator('[data-field-empty]').isVisible());
      await root.locator('[data-field-clear]').click();
      assert.equal(await group.inputValue(), '');
      assert.equal(await condition.inputValue(), '');
      assert.ok(await root.locator('[data-field-empty]').isHidden());
      await verify(all);
    } else {
      assert.deepEqual(await root.locator('[data-field-entry] > p:visible').allInnerTexts(), [
        'Strafe right to avoid the volley.', 'Jump over the fire rings.', 'Drink a frost potion.',
      ]);
      await root.screenshot({ path: `${out}/index-${mode}.png` });
    }
    console.log(`FieldIndex ${mode} passed`, url);
  } finally { await page.close(); }
}

async function verifyComposition(page, profile, width, label) {
  const field = profile === 'field';
  assert.equal(await page.locator('h1').count(),1);
  const shelves = page.locator('section.shelf');
  if (!profile) { assert.equal(await shelves.count(),0); return; }
  assert.deepEqual(await shelves.evaluateAll(nodes => nodes.map(n => n.id)),
    (field?['new','bosses','picks','older','spotlight']:['picks','bosses','new','older','spotlight']).map(id=>'shelf-'+id));
  const gallery = page.locator('#shelf-spotlight');
  assert.equal(await gallery.getAttribute('data-layout'),field?'overlay':'poster');
  assert.equal(await gallery.locator('li a').count(),2);
  assert.equal(await gallery.locator('img').count(),2);
  if (label === 'migrated') await gallery.screenshot({path:`${out}/gallery-${width}.png`});
  const feed = page.locator('#shelf-new');
  const urls = await feed.locator('li a').evaluateAll(nodes => nodes.map(n=>n.pathname));
  const archive = await page.locator('#shelf-older li a').evaluateAll(nodes => nodes.map(n=>n.pathname));
  assert.equal(new Set(urls).size,field?12:20);
  // Demo articles can be newer than the generated workshop notes. Check the
  // entire relative order of the dated series, not the mutable demo's rank.
  const samples = urls.filter(url => url.startsWith('/items/sample-'));
  assert.ok(samples.length >= 2, 'Need multiple workshop notes to verify ordering');
  assert.deepEqual(samples, samples.map((_, i) => `/items/sample-${19-i}/`));
  assert.ok(archive.length && archive.every(url => !urls.includes(url)));
  assert.deepEqual(await page.locator('#shelf-picks li a').evaluateAll(nodes=>nodes.map(n=>n.pathname)),['/guides/forging-guide/','/bosses/emberfang/']);
  assert.equal(await page.locator('#shelf-bosses li a[href^="/bosses/"]').count(),3);
  const shape = await feed.locator('li').evaluateAll(nodes => ['left','top'].map(key=>new Set(nodes.map(n=>Math.round(n.getBoundingClientRect()[key]))).size));
  assert.deepEqual(shape, width===1440 ? (field?[3,4]:[4,5]) : [1,urls.length]);
  console.log('Measured recent grid',label,profile,width,shape,urls.length);
  if(width===1440 && label==='migrated') await feed.screenshot({path:`${out}/recent-${shape.join('x')}.png`});
}

async function main() {
  const post = read('gefeisites/export/pages.json').find(entry => entry.kind === 'post')?.path;
  assert.ok(post && post !== '/', 'Missing article fixture');
  const profile = process.argv[2];
  const expected = profile === 'default' ? null : profile;
  for (const route of ['/', post]) {
    const file = path.join('dist', route, 'index.html');
    const tag = fs.readFileSync(file, 'utf8').match(/<html\b[^>]*>/i)?.[0];
    assert.ok(tag, file);
    const design = tag.match(/\sdata-wiki-design=["']?([^\s"'>]+)/i)?.[1];
    console.log(file, { design, expected });
    assert.equal(design ?? null, expected, file);
  }

  const servers = previews.map(([label, port]) => spawn(process.execPath,
    ['gefeisites/cli.mjs', 'preview', '--port', String(port), ...(label === 'original' ? ['--original'] : [])],
    { stdio: 'inherit' }));
  try {
    await Promise.all(previews.map(([, port]) => ready(port)));
    if (expected) {
      const url = `${origin(4336)}/bosses/emberfang/`;
      const browser = await chromium.launch();
      try {
        await checkIndex(browser, url, false, expected);
        await checkIndex(browser, url, true, expected);

      } finally { await browser.close(); }
    }
    await new Promise((resolve, reject) => {
      const test = spawn(process.execPath, ['gefeisites/tests/visual-parity.cjs'], { stdio: 'inherit' });
      test.on('error', reject);
      test.on('exit', code => code === 0 ? resolve() : reject(new Error(`Visual parity exited ${code}`)));
    });
    const { cases, searchTerm } = read(`${out}/results.json`);
    if (!process.env.PARITY_ROUTES) {
      const routes = ['/', '/bosses/', '/bosses/emberfang/'];
      assert.deepEqual(cases.map(({ route, width }) => [route, width]),
        [1440, 390].flatMap(width => routes.map(route => [route, width])), 'Missing demo category or article coverage');
    }
    const browser = await chromium.launch();
    const interactions = {};
    try {
      for (const [label, port] of previews) {
        for (const { route, width } of cases) {
          const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
          try {
            await checkPage(page, origin(port) + route, expected);
            assert.equal(await page.locator('html').getAttribute('data-palette'), expected === 'field' ? 'jade' : expected === 'tactical' ? 'amber' : 'default');
            if (expected) {
              assert.equal(await page.locator('html').getAttribute('data-polarity'), expected === 'field' ? 'light' : 'dark');
              assert.ok(await page.locator('[data-widget="SiteHeader:glass-bar"]').count(), 'SiteHeader glass-bar missing');
            }
            const selected = expected === 'field' ? ({'/bosses/':['rows','ArticleCover:framed'],'/bosses/emberfang/':['right-rail','TableOfContents:panel']})[route] : expected === 'tactical' ? ({'/':[null,'QuickStart:panel'],'/bosses/':['db-catalog','SiteHeader:glass-bar'],'/bosses/emberfang/':['wiki-rail','SiteHeader:glass-bar']})[route] : null;
            if (selected) {
              if (selected[0]) assert.ok(await page.locator(`[data-widget-layout="${selected[0]}"]`).count(),`Layout missing ${route}`);
              assert.ok(await page.locator(`[data-widget="${selected[1]}"]`).count(),`Override missing ${route}`);
            } else if (!expected) assert.equal(await page.locator('[data-widget-layout],[data-widget]').count(),0);
            if (route === '/') {
              await verifyComposition(page,expected,width,label);
              if (expected === 'tactical' && width === 1440) {
                assert.ok(await page.locator('[data-hero-layout="telemetry-split"]').count(), 'telemetry-split hero missing on tactical');
              }
            }
          }
          finally { await page.close(); }
        }
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
        interactions[label] = await interact(page, origin(port), post, searchTerm);
        await page.close();
      }
      assert.deepEqual(interactions.migrated, interactions.original);
      if (expected) {
        for (const [,port] of previews) await require('./ci-task-tools.cjs').checkTools(browser, `${origin(port)}/bosses/emberfang/`,out);
      }
    } finally {
      fs.writeFileSync(`${out}/interactions.json`, JSON.stringify(interactions, null, 2));
      await browser.close();
    }
  } finally {
    for (const server of servers) server.kill();
  }
}

main().catch(error => {
  console.error(error);
  fs.writeFileSync(`${out}/failure.txt`, error.stack || String(error));
  process.exitCode = 1;
});
