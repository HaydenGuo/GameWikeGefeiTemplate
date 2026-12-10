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
    for (const width of widths) {
      for (const route of routes) {
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        try {
          const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
          assert.ok(response, `No response for ${route}`);
          assert.equal(response.status(), 200, `Unexpected HTTP ${response.status()} for ${route}`);
          await page.evaluate(async () => {
            await Promise.all([...document.images].map((image) => {
              image.loading = 'eager';
              return image.decode().catch(() => {});
            }));
            await document.fonts.ready;
          });
          const check = await page.evaluate(() => ({
            overflow: document.documentElement.scrollWidth > window.innerWidth,
            brokenImages: [...document.images].filter((image) => image.getAttribute('src') && !image.naturalWidth).map((image) => image.getAttribute('src')),
            title: document.title.trim(),
            h1: document.querySelector('h1')?.textContent?.trim() || '',
            canonical: document.querySelector('link[rel="canonical"]')?.href || '',
          }));
          assert.equal(check.overflow, false, `Horizontal overflow on ${route} at ${width}px`);
          assert.deepEqual(check.brokenImages, [], `Broken images on ${route} at ${width}px: ${check.brokenImages.join(', ')}`);
          assert.ok(check.title.length > 0, `Empty title on ${route}`);
          assert.ok(check.h1.length > 0, `Missing h1 on ${route}`);
          if (values['check-canonical']) {
            assert.ok(check.canonical.length > 0, `Missing canonical on ${route}`);
            assert.equal(new URL(check.canonical).pathname, route, `Canonical pathname mismatch on ${route}`);
          }
          results.push({ route, width, status: response.status(), ...check });
        } finally {
          await page.close();
        }
      }
    }
    const outPath = path.resolve(values.output);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, JSON.stringify({ baseUrl, passed: results.length, results }, null, 2) + '\n');
    console.log(JSON.stringify({ baseUrl, passed: results.length, routesChecked: routes.length, widths }));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
