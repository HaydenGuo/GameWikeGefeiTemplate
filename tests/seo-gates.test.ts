import { describe, expect, it } from 'vitest';
import { auditHtmlDocument } from '../scripts/check-seo-gates';

const wrapHtml = (headExtra: string, body: string) => `<!doctype html>
<html lang="en">
<head>
  <title>Test Page</title>
  <meta name="description" content="Complete guide covering build progression, passive tree, and breakpoints." />
  ${headExtra}
</head>
<body>${body}</body>
</html>`;

describe('auditHtmlDocument SEO gates', () => {
  it('passes a clean page and allows empty alt="" on decorative images', () => {
    const html = wrapHtml(
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>',
      '<h1>Guide</h1><img src="/bg.png" alt="" aria-hidden="true" /><h2>Section</h2><img src="/chart.png" alt="Chart" />',
    );
    const res = auditHtmlDocument(html, '/guides/test/');
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it('errors on heading skips, missing alt attributes, and leaked body>sources', () => {
    const html = wrapHtml('', '<h1>Title</h1><h3>Skip</h3><img src="/x.png" /><p>body>sources</p>');
    const res = auditHtmlDocument(html, '/guides/filter/');
    expect(res.errors.some((e) => e.includes('heading level skip h1 -> h3'))).toBe(true);
    expect(res.errors.some((e) => e.includes('missing alt attribute'))).toBe(true);
    expect(res.errors.some((e) => e.includes('body>sources'))).toBe(true);
  });

  it('requires FAQPage JSON-LD on /faq/ routes that render <details> items', () => {
    const body = '<h1>Game FAQ</h1><details><summary>Q1</summary><p>A1</p></details>';
    expect(auditHtmlDocument(wrapHtml('', body), '/faq/').errors.some((e) => e.includes('FAQPage JSON-LD'))).toBe(true);
    expect(auditHtmlDocument(wrapHtml('<script type="application/ld+json">{"@type":"FAQPage"}</script>', body), '/faq/').errors).toEqual([]);
  });

  it('errors on duplicate FAQPage JSON-LD blocks and warns on >60 char title or external home hero CTA', () => {
    const dupHead = '<script type="application/ld+json">{"@type":"FAQPage"}</script><script type="application/ld+json">{"@type":"FAQPage"}</script>';
    expect(auditHtmlDocument(wrapHtml(dupHead, '<h1>FAQ</h1>'), '/faq/').errors.some((e) => e.includes('duplicate FAQPage'))).toBe(true);

    const longTitleHtml = '<!doctype html><html lang="en"><head><title>This Title Is Intentionally Over Sixty Characters Long For SERP Gates</title><meta name="description" content="Short clean description." /></head><body><h1>Home</h1><a data-home-slot="hero_primary" href="https://store.steampowered.com/app/1/">Play</a></body></html>';
    const res = auditHtmlDocument(longTitleHtml, '/');
    expect(res.errors).toEqual([]);
    expect(res.warnings.some((w) => w.includes('<title> is'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('hero primary CTA points externally'))).toBe(true);
  });
});
