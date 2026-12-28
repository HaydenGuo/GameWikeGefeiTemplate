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
    concurrency: { type: 'string', default: '3' },
    'test-search': { type: 'string' },
    output: { type: 'string', default: '.gefei/verify-live.json' },
  },
});

async function discoverRoutes() {
  if (values.routes) {
    return values.routes.split(',').map((item) => item.trim()).filter(Boolean);
  }
  try {
    const pages = JSON.parse(await fs.readFile(path.resolve('gefeisites/export/pages.json'), 'utf8'));
    const categories = pages.filter((p) => p.kind !== 'legal' && p.path !== '/' && p.path.split('/').filter(Boolean).length === 1).slice(0, 2);
    const posts = pages.filter((p) => p.kind === 'post').slice(0, 3);
    const legals = pages.filter((p) => p.kind === 'legal').slice(0, 2);
    return [...new Set(['/', ...categories.map((p) => p.path), ...posts.map((p) => p.path), ...legals.map((p) => p.path)])];
  } catch {
    return ['/', '/faq/', '/contact/'];
  }
}

async function runPool(items, concurrency, worker) {
  const results = [];
  let idx = 0;
  async function next() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

async function main() {
  const startedAt = Date.now();
  const { chromium } = resolveModule('PLAYWRIGHT_MODULE', 'playwright');
  const baseUrl = values['base-url'].replace(/\/+$/, '');
  const routes = await discoverRoutes();
  const widths = values.widths.split(',').map((n) => Number.parseInt(n.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
  const concurrency = Math.max(1, Number.parseInt(values.concurrency, 10) || 3);
  const executablePath = resolveBrowserExecutable();

  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--force-color-profile=srgb'],
    ...(executablePath ? { executablePath } : {}),
  });

  // Single browser context shares HTTP/memory cache across concurrent pages and viewport changes.
  const context = await browser.newContext({ viewport: { width: widths[0] || 1440, height: 900 } });
  const pvuvHits = [];
  let searchTest = null;

  try {
    const perRoute = await runPool(routes, concurrency, async (route) => {
      const page = await context.newPage();
      const pageErrors = [];
      const failedRequests = [];
      const nonFatalApi404 = [];

      page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));
      page.on('response', (res) => {
        const url = res.url();
        if (url.includes('pvuv.ai') || url.includes('/_p/')) {
          pvuvHits.push({ route, url, status: res.status() });
        }
        if (res.status() >= 400 && !url.includes('favicon') && !url.includes('/pagefind/pagefind-ui.js')) {
          if (url.includes('/api/game-deals')) nonFatalApi404.push({ url, status: res.status() });
          else failedRequests.push({ url, status: res.status() });
        }
      });

      const viewportChecks = [];
      try {
        await page.setViewportSize({ width: widths[0] || 1440, height: 900 });
        const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        assert.ok(response, `No response for ${route}`);
        assert.equal(response.status(), 200, `Unexpected HTTP ${response.status()} for ${route}`);

        // Wait for chunk loader if present on the page
        const hasChunks = await page.locator('[data-gf-chunks]').count();
        if (hasChunks > 0) {
          await page.waitForFunction(
            () => document.querySelectorAll('[data-gf-chunks], [data-gf-chunk], [data-page-chunk]').length === 0,
            null,
            { timeout: 15_000 },
          ).catch(() => {});
        }
        await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});

        for (const width of widths) {
          await page.setViewportSize({ width, height: width <= 500 ? 844 : 900 });
          await page.evaluate(async () => {
            for (let y = 0; y <= document.body.scrollHeight; y += 1600) {
              window.scrollTo(0, y);
              await new Promise((r) => setTimeout(r, 15));
            }
            window.scrollTo(0, 0);
            const pendingImgs = [...document.images].filter((img) => {
              if (!img.getAttribute('src') || img.closest('dialog:not([open])')) return false;
              const style = window.getComputedStyle(img);
              if (style.display === 'none' || img.offsetParent === null) return false;
              img.loading = 'eager';
              return !img.complete || img.naturalWidth === 0;
            });
            if (pendingImgs.length > 0) {
              await Promise.race([
                Promise.all(pendingImgs.map((img) => new Promise((resolve) => {
                  const done = () => resolve();
                  img.addEventListener('load', done, { once: true });
                  img.addEventListener('error', done, { once: true });
                }))),
                new Promise((r) => setTimeout(r, 8_000)),
              ]);
            }
            await document.fonts.ready;
          });

          const check = await page.evaluate(() => {
            const brokenImages = [...document.images]
              .filter((img) => {
                if (img.closest('dialog:not([open])') || !img.getAttribute('src')) return false;
                if (img.offsetParent === null) return false;
                return img.complete && img.naturalWidth === 0;
              })
              .map((img) => img.getAttribute('src'));
            const distortedCards = [...document.querySelectorAll('.wiki-entries > .card')]
              .map((card) => {
                const rect = card.getBoundingClientRect();
                const img = card.querySelector('img');
                const imgRect = img ? img.getBoundingClientRect() : null;
                if (rect.height > 480 && imgRect && imgRect.height > 0 && imgRect.height / rect.height < 0.25) {
                  return { height: Math.round(rect.height), width: Math.round(rect.width), imgHeight: Math.round(imgRect.height) };
                }
                return null;
              })
              .filter(Boolean);
            return {
              overflow: document.documentElement.scrollWidth > window.innerWidth,
              visibleImgs: document.images.length,
              brokenImages,
              distortedCards,
              hasChunkPlaceholder: document.querySelectorAll('[data-gf-chunks], [data-gf-chunk], [data-page-chunk]').length > 0,
              title: document.title.trim(),
              h1: document.querySelector('h1')?.textContent?.trim() || '',
              canonical: document.querySelector('link[rel="canonical"]')?.href || '',
            };
          });
          viewportChecks.push({ route, width, status: response.status(), pageErrors: [...pageErrors], failedRequests: [...failedRequests], nonFatalApi404: [...nonFatalApi404], ...check });
        }

        if (values['test-search'] && route === '/' && !searchTest) {
          const trigger = page.locator('#search-trigger').first();
          await trigger.click();
          await page.waitForSelector('#search-modal[open]', { timeout: 10_000 });
          const input = page.locator('#search-modal input.pagefind-ui__search-input').first();
          await input.waitFor({ state: 'visible', timeout: 12_000 });
          await input.fill(values['test-search']);
          await page.waitForSelector('#search-modal .pagefind-ui__result', { timeout: 10_000 });
          const resultCount = await page.locator('#search-modal .pagefind-ui__result').count();
          assert.ok(resultCount > 0, `Search for "${values['test-search']}" returned 0 results`);
          searchTest = { query: values['test-search'], resultCount };
        }
      } finally {
        await page.close();
      }
      return viewportChecks;
    });

    const results = perRoute.flat();
    const failedChecks = results.filter(
      (r) => r.status !== 200 || r.pageErrors.length > 0 || r.failedRequests.length > 0 || r.overflow || r.brokenImages.length > 0 || (r.distortedCards && r.distortedCards.length > 0) || r.hasChunkPlaceholder,
    ).length;

    const summary = {
      baseUrl,
      elapsedMs: Date.now() - startedAt,
      totalChecks: results.length,
      failedChecks,
      searchTest,
      pvuvRequestsCount: pvuvHits.length,
      pvuvStatuses: [...new Set(pvuvHits.map((p) => p.status))],
      results,
    };

    const outPath = path.resolve(values.output);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({
      baseUrl,
      elapsedMs: summary.elapsedMs,
      totalChecks: summary.totalChecks,
      failedChecks: summary.failedChecks,
      searchTest: summary.searchTest,
      pvuvRequestsCount: summary.pvuvRequestsCount,
      pvuvStatuses: summary.pvuvStatuses,
    }));
    if (failedChecks > 0) process.exitCode = 1;
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
