import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('template hygiene, FAQ contract, and validation gates (v1.3.0)', () => {
  it('removes hardcoded game-genre, open-source PR, and Vercel copy from LegalContent.astro', () => {
    const legal = read('src/components/layout/LegalContent.astro');
    expect(legal).not.toContain('Boss strategies and attack patterns');
    expect(legal).not.toContain('Active redeemable codes (updated daily)');
    expect(legal).not.toContain('submit changes via pull requests');
    expect(legal).not.toContain('Cloudflare / Vercel');
    expect(legal).not.toContain('{site.name} channel');
    expect(legal).toContain('PUBLIC_GISCUS_REPO');
    expect(legal).toContain('redditMatch');
  });

  it('uses configurable legalLastUpdated instead of hardcoded 2026-08-11 across legal routes', () => {
    const legalPage = read('src/components/layout/LegalPage.astro');
    expect(legalPage).toContain('site.legalLastUpdated');
    for (const rel of [
      'src/pages/about.astro',
      'src/pages/contact.astro',
      'src/pages/copyright.astro',
      'src/pages/privacy-policy.astro',
      'src/pages/terms-of-service.astro',
      'src/pages/[locale]/[legal].astro',
    ]) {
      expect(read(rel)).not.toContain('2026-08-11');
    }
  });

  it('removes hardcoded demo genres from llms.txt.ts and honors site.llmsBrief', () => {
    const llms = read('src/pages/llms.txt.ts');
    expect(llms).not.toContain('boss guides, tier lists, codes, items');
    expect(llms).toContain('llmsBrief');
  });

  it('supports overviewFaq in ListPage.astro and exports it in gefeisites/export.mjs', () => {
    const listPage = read('src/components/article/ListPage.astro');
    const exporter = read('gefeisites/export.mjs');
    expect(listPage).toContain('overviewFaq');
    expect(listPage).toContain('faqPageJsonLd');
    expect(exporter).toContain('overviewFaqByPath');
  });

  it('validates Callout type in Callout.astro and check-content.ts', () => {
    const callout = read('src/components/mdx/Callout.astro');
    const checkContent = read('scripts/check-content.ts');
    expect(callout).toContain('Invalid <Callout type=');
    expect(checkContent).toContain('CALLOUT_TYPE_RE');
    expect(checkContent).toContain('VALID_CALLOUT_TYPES');
  });

  it('runs check:fast in gefei:ship-fast and keeps version synced across package.json and landing.ts', () => {
    const pkg = JSON.parse(read('package.json'));
    const landing = read('src/config/landing.ts');
    expect(pkg.scripts['gefei:ship-fast']).toContain('pnpm check:fast');
    expect(pkg.scripts['gefei:ship-fast']).not.toContain('--status');
    expect(landing).toContain(`export const PROJECT_VERSION = '${pkg.version}';`);
  });
});

describe('v1.5.0 pure-engine zero-404 guards, Callout aliases, and 3-way sync-template protection', () => {
  it('supports note and warning Callout aliases and eliminates mojibake duplicate requirements file', () => {
    const callout = read('src/components/mdx/Callout.astro');
    const checkContent = read('scripts/check-content.ts');
    expect(callout).toContain("note: 'info'");
    expect(callout).toContain("warning: 'warn'");
    expect(checkContent).toContain("'note'");
    expect(checkContent).toContain("'warning'");
    expect(existsSync(resolve(root, 'requirements/00浜嬪疄鏉ユ簮.md'))).toBe(false);
    expect(existsSync(resolve(root, 'requirements/00事实来源.md'))).toBe(true);
  });

  it('guards pure-engine client scripts against 404 Pagefind/API fetches and marks hoisted site styles', () => {
    expect(read('src/components/header/SearchButton.astro')).toContain("hasAttribute('data-pure-engine')");
    expect(read('src/components/home/HomePage.astro')).toContain("hasAttribute?.('data-pure-engine')");
    expect(read('src/components/deals/DealsPage.astro')).toContain("hasAttribute?.('data-pure-engine')");
    expect(read('src/components/article/ArticlePage.astro')).toContain("hasAttribute?.('data-pure-engine')");
    const baseLayout = read('src/components/layout/BaseLayout.astro');
    expect(baseLayout).toContain('data-site-style="design"');
    expect(baseLayout).toContain('data-site-style="palette"');
    expect(baseLayout).toContain('data-site-style="modules"');
    expect(baseLayout).toContain('data-site-script="stats-bridge"');
    expect(baseLayout).toContain('event.__gfTracked');
    expect(baseLayout).not.toContain('__gfPvuvTracked');

    const searchBtn = read('src/components/header/SearchButton.astro');
    expect(searchBtn).toContain('data-site-script="search-ui"');
    expect(searchBtn).not.toContain('}/_d/search/index');

    const articlePage = read('src/components/article/ArticlePage.astro');
    expect(articlePage).toContain('data-site-script="article-ui"');
    expect(articlePage).toContain('data-gf-like');
    expect(articlePage).toContain('data-gf-like-count');
    expect(articlePage).toContain('data-gf-share');
    expect(articlePage).toContain('data-gf-share-msg');
    expect(articlePage).not.toMatch(/\.dataset\.gf[A-Z]/);
    expect(articlePage).not.toContain('data-gf-comment-form');
  });

  it('detects 3-way local modifications in scripts/sync-template.mjs instead of blindly overwriting', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'sync-template-3way-'));
    try {
      const fromDir = join(scratch, 'template');
      const toDir = join(scratch, 'site');
      mkdirSync(join(fromDir, 'src/themes'), { recursive: true });
      mkdirSync(join(fromDir, 'src/styles/modules'), { recursive: true });
      writeFileSync(join(fromDir, 'src/themes/design.ts'), 'export const v = 1;\n');
      writeFileSync(join(fromDir, 'src/styles/modules/base.css'), '.wm{display:block}\n');
      for (const rel of [
        'src/lib/home-composition.ts',
        'src/lib/widget-registry.ts',
        'src/lib/module-styles.ts',
        'src/components/home/HeroBlocks.astro',
        'src/components/home/blocks/HomeModulesPack.astro',
        'src/components/mdx/ProgressTracker.astro',
        'src/components/mdx/ItemTooltipCard.astro',
      ]) {
        mkdirSync(join(fromDir, rel, '..'), { recursive: true });
        writeFileSync(join(fromDir, rel), '// v1\n');
      }
      cpSync(fromDir, toDir, { recursive: true });
      // Satisfy consumer contract markers in target site
      mkdirSync(join(toDir, 'src/components/layout'), { recursive: true });
      mkdirSync(join(toDir, 'src/components/article'), { recursive: true });
      writeFileSync(join(toDir, 'src/components/layout/BaseLayout.astro'), 'moduleStylesCss pageKind');
      writeFileSync(join(toDir, 'src/components/layout/LocaleLayout.astro'), "'pill-dock' 'atlas-index' pageKind");
      writeFileSync(join(toDir, 'src/components/home/HomePage.astro'), 'optimizeThumb codex-ledger pageKind="home"');
      writeFileSync(join(toDir, 'src/components/article/ArticlePage.astro'), 'hero-banner db-dossier pageKind="article"');
      writeFileSync(join(toDir, 'src/components/article/ListPage.astro'), 'pageKind="category"');

      const syncScript = resolve(root, 'scripts/sync-template.mjs');
      const first = spawnSync(process.execPath, [syncScript, '--from', fromDir, '--to', toDir, '--apply'], { encoding: 'utf8' });
      expect(first.status).toBe(0);
      expect(existsSync(join(toDir, '.template-sync-state.json'))).toBe(true);

      // Modify both upstream AND local differently -> 3-way conflict must block overwrite (exit 2)
      writeFileSync(join(fromDir, 'src/themes/design.ts'), 'export const v = 2;\n');
      writeFileSync(join(toDir, 'src/themes/design.ts'), 'export const v = "custom-local";\n');

      const conflict = spawnSync(process.execPath, [syncScript, '--from', fromDir, '--to', toDir, '--apply'], { encoding: 'utf8' });
      expect(conflict.status).toBe(2);
      expect(readFileSync(join(toDir, 'src/themes/design.ts'), 'utf8')).toContain('custom-local');
      const report = JSON.parse(conflict.stdout);
      expect(report.requires_merge.some((r: { file: string; reason?: string }) => r.file === 'src/themes/design.ts' && r.reason === 'local_modified_since_last_sync')).toBe(true);

      // First-sync fail-closed when baseline is missing and local diverges from upstream
      rmSync(join(toDir, '.template-sync-state.json'), { force: true });
      const missingBaseline = spawnSync(process.execPath, [syncScript, '--from', fromDir, '--to', toDir, '--apply'], { encoding: 'utf8' });
      expect(missingBaseline.status).toBe(2);
      expect(readFileSync(join(toDir, 'src/themes/design.ts'), 'utf8')).toContain('custom-local');
      expect(JSON.parse(missingBaseline.stdout).requires_merge.some((r: { file: string; reason?: string }) => r.file === 'src/themes/design.ts' && r.reason === 'baseline_missing')).toBe(true);

      // --init-baseline records current local state without overwriting local edits
      const initBase = spawnSync(process.execPath, [syncScript, '--from', fromDir, '--to', toDir, '--init-baseline', '--apply'], { encoding: 'utf8' });
      expect(initBase.status).toBe(0);
      expect(readFileSync(join(toDir, 'src/themes/design.ts'), 'utf8')).toContain('custom-local');
      const afterInit = spawnSync(process.execPath, [syncScript, '--from', fromDir, '--to', toDir, '--apply'], { encoding: 'utf8' });
      expect(afterInit.status).toBe(2);
      expect(JSON.parse(afterInit.stdout).requires_merge.some((r: { file: string; reason?: string }) => r.file === 'src/themes/design.ts' && r.reason === 'local_modified_since_last_sync')).toBe(true);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it('guards rows category layout, modular quickStartMetadata, and live card distortion checks (v1.6.1)', () => {
    const listPage = read('src/components/article/ListPage.astro');
    expect(listPage).toContain('grid-template-columns: minmax(0, 1fr) !important;');
    expect(listPage).toContain('@media (min-width: 640px)');

    const homePage = read('src/components/home/HomePage.astro');
    expect(homePage).toContain('home.start?.cards');

    const homeModules = read('src/components/home/blocks/HomeModulesPack.astro');
    expect(homeModules).not.toContain('<a href={recentPath(locale)}>All guides →</a>');

    const verifyLive = read('gefeisites/tests/verify-live.cjs');
    expect(verifyLive).toContain('distortedCards');
  });
});
