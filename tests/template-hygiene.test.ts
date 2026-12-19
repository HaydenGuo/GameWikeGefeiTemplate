import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
    expect(landing).toContain(`export const PROJECT_VERSION = '${pkg.version}';`);
  });
});
