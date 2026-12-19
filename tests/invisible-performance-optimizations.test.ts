import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { consumeFirstArticleImagePriority } from '../src/lib/article-images';
import { buildFontHead, minifyInlineScripts } from '../gefeisites/export.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('invisible performance & LCP optimizations', () => {
  it('prioritizes only the first ArticleImage per Request via module-scoped WeakSet', () => {
    const reqA = new Request('https://example.test/guides/weapon-tier-list/');
    const reqB = new Request('https://example.test/guides/beginner-guide/');

    expect(consumeFirstArticleImagePriority(reqA)).toBe(true);
    expect(consumeFirstArticleImagePriority(reqA)).toBe(false);
    expect(consumeFirstArticleImagePriority(reqA)).toBe(false);
    expect(consumeFirstArticleImagePriority(reqB)).toBe(true);
    expect(consumeFirstArticleImagePriority(reqB)).toBe(false);
  });

  it('wires WebP getImage covers, preloadImage <link>, and hero fetchpriority without changing visible UI', () => {
    const articlePage = read('src/components/article/ArticlePage.astro');
    const articleImage = read('src/components/mdx/ArticleImage.astro');
    const baseLayout = read('src/components/layout/BaseLayout.astro');
    const localeLayout = read('src/components/layout/LocaleLayout.astro');
    const homePage = read('src/components/home/HomePage.astro');
    const globals = read('src/styles/globals.css');

    expect(articlePage).toContain('const coverSource = bodyFirstImage ? resolveArticleImage(bodyFirstImage) : undefined;');
    expect(articlePage).toContain("await getImage({ src: coverSource, width: Math.min(coverSource.width, 1200), format: 'webp' })");
    expect(articlePage).toContain("await getImage({ src: coverSource, width: Math.min(coverSource.width, 800), format: 'webp' })");
    expect(articlePage).toContain('preloadImage={preloadCoverHref}');

    expect(articleImage).toContain('consumeFirstArticleImagePriority(Astro.request)');
    expect(articleImage).toContain("loading={isPriority ? 'eager' : 'lazy'}");
    expect(articleImage).toContain("decoding={isPriority ? 'sync' : 'async'}");
    expect(articleImage).toContain("fetchpriority={isPriority ? 'high' : undefined}");

    expect(baseLayout).toContain('<link rel="preload" as="image" href={preloadImage} fetchpriority="high" />');
    expect(localeLayout).toContain('preloadImage?: string;');
    expect(homePage).toContain('preloadImage={heroPreloadImage}');
    expect(homePage).toContain('fetchpriority="high"');

    expect(globals).toMatch(/footer\s*\{[\s\S]*content-visibility:\s*auto;/);
  });

  it('hoists Google Fonts preconnects without duplicating existing hints', () => {
    expect(buildFontHead(new Set())).toBe('');

    const links = new Set([
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600&display=swap" />',
    ]);
    const head = buildFontHead(links);
    expect(head).toContain('<link rel="preconnect" href="https://fonts.googleapis.com">');
    expect(head).toContain('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');

    const dedupedLinks = new Set([
      '<link rel="preconnect" href="https://fonts.googleapis.com" />',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600&display=swap" />',
    ]);
    const dedupedHead = buildFontHead(dedupedLinks);
    expect(dedupedHead.match(/https:\/\/fonts\.googleapis\.com(?=["'])/g)?.length).toBe(1);
    expect(dedupedHead).toContain('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
  });

  it('minifies inline JS while leaving JSON-LD / gf-ab-patch untouched and preserving all 5 PVUV events', () => {
    const sample = `
      <script type="application/ld+json">{"@type": "WebSite", "name": "Keep JSON"}</script>
      <script type="application/json" id="gf-ab-patch">{"text":{"h1":"Keep AB"}}</script>
      <script is:inline>
        // comment that should be stripped
        (() => {
          const events = [
            'homepage_nav_click',
            'wiki_search_use',
            'wiki_search_zero',
            'wiki_toc_click',
            'wiki_deep_read',
          ];
          if (typeof window.pvuv === 'function') {
            events.forEach((name) => window.pvuv('event', name, {}));
          }
        })();
      </script>
    `;
    const out = minifyInlineScripts(sample);
    expect(out.length).toBeLessThan(sample.length);
    expect(out).toContain('{"@type": "WebSite", "name": "Keep JSON"}');
    expect(out).toContain('{"text":{"h1":"Keep AB"}}');
    expect(out).not.toContain('comment that should be stripped');
    for (const ev of [
      'homepage_nav_click',
      'wiki_search_use',
      'wiki_search_zero',
      'wiki_toc_click',
      'wiki_deep_read',
    ]) {
      expect(out).toContain(ev);
    }
  });
});
