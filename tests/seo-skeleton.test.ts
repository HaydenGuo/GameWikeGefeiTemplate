import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8');

describe('SEO skeleton, layout balance, and GeFeiSites contracts', () => {
  it('uses h2/h3 in DecisionFilter so above-the-fold tools avoid H1-to-H3 heading skips', () => {
    const src = read('src/components/mdx/DecisionFilter.astro');
    expect(src).toContain('<h2 class="mt-1 text-lg font-bold">{title}</h2>');
    expect(src).toContain('<h3 class="font-semibold">{item.label}</h3>');
  });

  it('avoids > separators in ArticlePage hidden template metadata', () => {
    const src = read('src/components/article/ArticlePage.astro');
    expect(src).not.toContain("ARTICLE_TEMPLATE.format.join('>')");
  });

  it('renders 4-col Recent Updates, 3-col Popular row, and optional home.editorial with FAQPage JSON-LD', () => {
    const home = read('src/components/home/HomePage.astro');
    expect(home).toContain('home.updates?.limit ?? 8');
    expect(home).toContain('lg:grid-cols-4');
    expect(home).toContain('<ul class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">');
    expect(home).toContain('home.editorial');
    expect(home).toContain('faqPageJsonLd');
  });

  it('supports overviewTable in ListPage', () => {
    const list = read('src/components/article/ListPage.astro');
    expect(list).toContain('overviewTable');
  });

  it('merges optional theme/style.css and permits decorative alt="" in gefeisites', () => {
    const proj = read('gefeisites/lib/project.mjs');
    const imp = read('gefeisites/lib/import.mjs');
    expect(proj).toContain("theme['style.css']");
    expect(proj).toContain('missing alt attribute');
    expect(imp).toContain('mergedStyleCss');
  });
});
