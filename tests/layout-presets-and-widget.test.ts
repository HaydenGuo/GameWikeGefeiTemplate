import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rewriteSiteTs, type SkinInput } from '../scripts/lib/apply-rewrites';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('layout presets, CSS slimming, and InteractiveDecisionWidget contract', () => {
  it('supports classic, editorial, and databank structural presets across config and templates', () => {
    const siteTs = read('src/config/site.ts');
    const baseLayout = read('src/components/layout/BaseLayout.astro');
    const homePage = read('src/components/home/HomePage.astro');
    const articlePage = read('src/components/article/ArticlePage.astro');
    const siteFooter = read('src/components/footer/SiteFooter.astro');
    const globals = read('src/styles/globals.css');

    expect(siteTs).toContain("export type LayoutPreset = 'classic' | 'editorial' | 'databank'");
    expect(siteTs).toContain("layoutPreset: 'classic'");
    expect(baseLayout).toContain('data-layout-preset={layoutPreset}');
    expect(homePage).toContain('data-preset-block="databank-index"');
    expect(homePage).toContain('data-preset-block="editorial-masthead"');
    expect(articlePage).toContain('data-article-layout={layoutPreset}');
    expect(articlePage).toContain('data-preset-block="databank-telemetry"');
    expect(siteFooter).toContain('data-footer-preset={layoutPreset}');
    expect(globals).toContain('html[data-layout-preset="editorial"]');
    expect(globals).toContain('html[data-layout-preset="databank"]');
  });

  it('propagates layoutPreset through rewriteSiteTs without breaking existing fields', () => {
    const sampleSiteTs = read('src/config/site.ts');
    const input: SkinInput = {
      gameName: 'Test Game',
      shortName: 'TG',
      domain: 'testgame.wiki',
      tagline: 'Test tagline',
      description: 'Test description',
      legalNotice: 'Fan-made site.',
      themeHex: '#3b82f6',
      platform: 'PC',
      developer: 'Dev',
      genre: 'Strategy',
      releaseDate: '2026-12-18',
      officialUrl: 'https://example.com',
      locales: ['en'],
      categories: [{ key: 'guides', icon: 'lucide:book-open' }],
      clearContent: false,
      clearLanding: false,
      homePreset: 'guides',
      layoutPreset: 'databank',
    };
    const rewritten = rewriteSiteTs(sampleSiteTs, input);
    expect(rewritten).not.toBeNull();
    expect(rewritten).toContain("layoutPreset: 'databank'");
  });

  it('ships generic InteractiveDecisionWidget with static fallback and zero fork names', () => {
    const widgetPath = 'src/components/mdx/InteractiveDecisionWidget.astro';
    expect(existsSync(resolve(root, widgetPath))).toBe(true);
    const src = read(widgetPath);
    expect(src).toContain('data-interactive-widget={mode}');
    expect(src).toContain('aria-live="polite"');
    expect(src).toContain('staticHeading');
    expect(src).toContain('data-idw-select');
    expect(src).toContain('data-idw-chip');
    expect(src).not.toMatch(/Dirt Town|Defilade|Planet Zoo|Anvil Quest|Valheim/i);
  });

  it('avoids duplicate prose-base rules in ImageText.astro', () => {
    const imgText = read('src/components/mdx/ImageText.astro');
    expect(imgText).not.toContain('prose-base');
    expect(imgText).toContain('prose max-w-none dark:prose-invert');
  });
});
