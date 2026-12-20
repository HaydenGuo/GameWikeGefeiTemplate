const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');

function resolveModule(envKey, name) {
  if (process.env[envKey]) return require(process.env[envKey]);
  try {
    return require(name);
  } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') throw error;
  }
  const fallback = path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', name);
  if (fsSync.existsSync(fallback)) return require(fallback);
  throw new Error(`Cannot resolve module "${name}". Install it or set ${envKey}.`);
}

function resolveBrowserExecutable() {
  if (process.env.BROWSER_EXECUTABLE) return process.env.BROWSER_EXECUTABLE;
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  return candidates.find((candidate) => fsSync.existsSync(candidate));
}

const { values } = parseArgs({
  options: {
    'base-url': { type: 'string', default: 'http://127.0.0.1:4336' },
    routes: { type: 'string' },
    widths: { type: 'string', default: '1440,390' },
    'check-canonical': { type: 'boolean', default: false },
    'strict-tables': { type: 'boolean', default: false },
    'test-search': { type: 'string' },
    output: { type: 'string', default: '.gefei/verify-health.json' },
  },
});

async function discoverRoutes() {
  if (values.routes) {
    return values.routes.split(',').map((item) => item.trim()).filter(Boolean);
  }
  const pages = JSON.parse(await fs.readFile(path.resolve('gefeisites/export/pages.json'), 'utf8'));
  const categories = pages.filter((page) => page.kind !== 'legal' && page.path !== '/' && page.path.split('/').filter(Boolean).length === 1).slice(0, 2);
  const posts = pages.filter((page) => page.kind === 'post').slice(0, 3);
  const legals = pages.filter((page) => page.kind === 'legal').slice(0, 3);
  return [...new Set(['/', ...categories.map((p) => p.path), ...posts.map((p) => p.path), ...legals.map((p) => p.path)])];
}

async function main() {
  const { chromium } = resolveModule('PLAYWRIGHT_MODULE', 'playwright');
  const baseUrl = values['base-url'].replace(/\/+$/, '');
  const routes = await discoverRoutes();
  const widths = values.widths.split(',').map((item) => Number.parseInt(item.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
  const executablePath = resolveBrowserExecutable();
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--force-color-profile=srgb'],
    ...(executablePath ? { executablePath } : {}),
  });
  const results = [];
  try {
    let searchTest = null;
    for (const width of widths) {
      for (const route of routes) {
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));
        try {
          const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'load', timeout: 30_000 });
          assert.ok(response, `No response for ${route}`);
          assert.equal(response.status(), 200, `Unexpected HTTP ${response.status()} for ${route}`);
          await page.evaluate(async () => {
            for (let y = 0; y <= document.body.scrollHeight; y += 600) {
              window.scrollTo(0, y);
              await new Promise((resolve) => setTimeout(resolve, 40));
            }
            window.scrollTo(0, 0);
            await Promise.all([...document.images].map((image) => {
              image.loading = 'eager';
              return image.decode().catch(() => {});
            }));
            await document.fonts.ready;
          });
          await page.waitForLoadState('networkidle').catch(() => {});
          const check = await page.evaluate(() => {
            const crushedTableCells = [];
            if (window.innerWidth <= 430) {
              for (const cell of document.querySelectorAll('table th, table td')) {
                const rect = cell.getBoundingClientRect();
                const text = (cell.textContent || '').trim();
                const style = window.getComputedStyle(cell);
                const lineHeight = Number.parseFloat(style.lineHeight) || 20;
                if (rect.width > 0 && rect.width < 42 && text.length >= 6 && rect.height > lineHeight * 3.5) {
                  crushedTableCells.push(text.slice(0, 32));
                }
              }
            }
            return {
              overflow: document.documentElement.scrollWidth > window.innerWidth,
              brokenImages: [...document.images]
                .filter((image) => !image.closest('dialog:not([open])') && image.getAttribute('src') && !image.naturalWidth)
                .map((image) => image.getAttribute('src')),
              crushedTableCells: crushedTableCells.slice(0, 10),
              title: document.title.trim(),
              h1: document.querySelector('h1')?.textContent?.trim() || '',
              canonical: document.querySelector('link[rel="canonical"]')?.href || '',
            };
          });
          if (values['test-search'] && route === '/' && !searchTest) {
            const trigger = page.locator('#search-trigger').first();
            await trigger.click();
            await page.waitForSelector('#search-modal[open]', { timeout: 10_000 });
            const input = page.locator('#search-modal input.pagefind-ui__search-input').first();
            await input.waitFor({ state: 'visible', timeout: 15_000 });
            await input.fill(values['test-search']);
            await page.waitForSelector('#search-modal .pagefind-ui__result', { timeout: 10_000 });
            const resultCount = await page.locator('#search-modal .pagefind-ui__result').count();
            assert.ok(resultCount > 0, `Search for "${values['test-search']}" returned 0 results`);
            searchTest = { query: values['test-search'], resultCount };
          }
          assert.deepEqual(pageErrors, [], `Uncaught pageerror on ${route} at ${width}px: ${pageErrors.join('; ')}`);
          assert.equal(check.overflow, false, `Horizontal overflow on ${route} at ${width}px`);
          assert.deepEqual(check.brokenImages, [], `Broken images on ${route} at ${width}px: ${check.brokenImages.join(', ')}`);
          if (values['strict-tables']) {
            assert.deepEqual(check.crushedTableCells, [], `Crushed mobile table cells on ${route} at ${width}px: ${check.crushedTableCells.join(', ')}`);
          }
          assert.ok(check.title.length > 0, `Empty title on ${route}`);
          assert.ok(check.h1.length > 0, `Missing h1 on ${route}`);
          if (values['check-canonical']) {
            assert.ok(check.canonical.length > 0, `Missing canonical on ${route}`);
            assert.equal(new URL(check.canonical).pathname, route, `Canonical pathname mismatch on ${route}`);
          }
          results.push({ route, width, status: response.status(), pageErrors, ...check });
        } finally {
          await page.close();
        }
      }
    }
    const outPath = path.resolve(values.output);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, JSON.stringify({ baseUrl, passed: results.length, searchTest, results }, null, 2) + '\n');
    console.log(JSON.stringify({ baseUrl, passed: results.length, routesChecked: routes.length, widths, searchTest }));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
