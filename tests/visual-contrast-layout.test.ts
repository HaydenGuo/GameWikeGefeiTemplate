import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readCss = (name: string) => readFileSync(`src/styles/modules/${name}.css`, 'utf8');

describe('visual contrast and above-the-fold layout contracts (v1.6.1)', () => {
  it('fixes ink-brand header contrast in light and dark modes without touching #search-modal buttons', () => {
    const css = readCss('header-bars');
    expect(css).toContain('.wm-header-ink .wm-brand-pill .game-art-wordmark');
    expect(css).toContain('html.dark .wm-header-ink');
    expect(css).toContain('html.dark .wm-header-ink .wm-brand-pill');
    expect(css).toContain('.wm-header-ink #search-trigger');
    expect(css).toContain('.wm-header-ink #theme-toggle');
    expect(css).toContain('.wm-header-ink details > summary');
    expect(css).not.toMatch(/\.wm-header-ink\s+dialog\s+button/);
  });

  it('compacts hero-banner article headers and exposes WCAG-safe status badges', () => {
    const css = readCss('inner-layouts');
    expect(css).toContain('min-height: clamp(14rem, 23vw, 19rem);');
    expect(css).toContain('margin-bottom: 1.35rem;');
    expect(css).toContain('padding: clamp(1.1rem, 2.4vw, 1.8rem);');
    expect(css).toContain('.wm-status-badge--verified');
    expect(css).toContain('.wm-status-badge--pending');
    expect(css).toContain('.dark .wm-status-badge--verified');
    expect(css).toContain('.dark .wm-status-badge--pending');
  });

  it('tightens comic-split hero budget and prevents single-button CTA wrapping', () => {
    const css = readCss('hero-classic-pack');
    expect(css).toContain('padding: clamp(1.35rem, 2.8vw, 2.25rem) clamp(1.25rem, 4vw, 3rem);');
    expect(css).toContain('font-size: clamp(2rem, 3.8vw, 3.35rem);');
    expect(css).toContain('white-space: nowrap;');
  });

  it('adds rotating top-accent stripes to portal hub cards for scannable hierarchy', () => {
    const css = readCss('home-modules-core');
    expect(css).toContain('border-top: 3px solid var(--portal-accent, hsl(var(--brand)));');
    expect(css).toContain('.wm-portal-card:nth-child(5n+2)');
    expect(css).toContain('.wm-portal-card:nth-child(5n+5)');
  });
});
