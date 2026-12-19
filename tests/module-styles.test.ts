import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Vitest's node environment stubs `.css?raw` imports to empty strings when
// `test.css` is disabled; load the real slice files here while keeping Vite's
// static `?raw` imports intact for Astro/Cloudflare builds.
const loadSlice = vi.hoisted(() => async (name: string) => {
  const { readFileSync: read } = await import('node:fs');
  return { default: read(`src/styles/modules/${name}.css`, 'utf8') };
});

vi.mock('../src/styles/modules/base.css?raw', () => loadSlice('base'));
vi.mock('../src/styles/modules/header-bars.css?raw', () => loadSlice('header-bars'));
vi.mock('../src/styles/modules/header-sidebar.css?raw', () => loadSlice('header-sidebar'));
vi.mock('../src/styles/modules/header-pilldock.css?raw', () => loadSlice('header-pilldock'));
vi.mock('../src/styles/modules/footer-variants.css?raw', () => loadSlice('footer-variants'));
vi.mock('../src/styles/modules/footer-atlas.css?raw', () => loadSlice('footer-atlas'));
vi.mock('../src/styles/modules/hero-classic-pack.css?raw', () => loadSlice('hero-classic-pack'));
vi.mock('../src/styles/modules/hero-codex.css?raw', () => loadSlice('hero-codex'));
vi.mock('../src/styles/modules/home-modules-core.css?raw', () => loadSlice('home-modules-core'));
vi.mock('../src/styles/modules/home-modules-codex.css?raw', () => loadSlice('home-modules-codex'));
vi.mock('../src/styles/modules/inner-layouts.css?raw', () => loadSlice('inner-layouts'));
vi.mock('../src/styles/modules/material-skins.css?raw', () => loadSlice('material-skins'));
vi.mock('../src/styles/modules/material-codex.css?raw', () => loadSlice('material-codex'));

import { moduleStylesCss, selectModuleStyleKeys } from '../src/lib/module-styles';
import type { Composition } from '../src/lib/home-composition';
import type { WidgetDesign } from '../src/lib/widget-registry';

describe('module style tree-shaking', () => {
  it('emits zero bytes for unconfigured default sites', () => {
    expect(selectModuleStyleKeys({}, {})).toEqual([]);
    expect(moduleStylesCss({}, {})).toBe('');
  });

  it('selects only Codex slices and cuts size significantly vs all 13 slices', () => {
    const composition: Composition = {
      gameIdentity: {
        hero: 'codex-ledger',
        polarity: 'dark',
        material: 'codex',
      },
      homeModules: [
        { type: 'hub-cards' },
        { type: 'asymmetric-desk' },
        { type: 'cta-bar' },
        { type: 'editorial' },
        { type: 'recent', id: 'latest', layout: 'grid', columns: 3, rows: 1 },
      ],
    };
    const widgets: WidgetDesign = {
      layouts: {
        category: 'db-catalog',
        article: 'db-dossier',
      },
      components: {
        SiteHeader: 'pill-dock',
        SiteFooter: 'atlas-index',
      },
    };

    expect(selectModuleStyleKeys(composition, widgets)).toEqual([
      'base',
      'header-pilldock',
      'footer-atlas',
      'hero-codex',
      'home-modules-codex',
      'inner-layouts',
      'material-codex',
    ]);

    const css = moduleStylesCss(composition, widgets);
    expect(css.length).toBeGreaterThan(0);
    expect(css.length).toBeLessThan(65000);
    expect(moduleStylesCss(composition, widgets, 'home').length).toBeLessThan(css.length);
    expect(moduleStylesCss(composition, widgets, 'article').length).toBeLessThan(50000);
    expect(css).toContain('.wm-codex-masthead');
    expect(css).toContain('data-material="codex"');
  });

  it('excludes codex selectors on sidebar + hud recipes', () => {
    const composition: Composition = {
      gameIdentity: {
        hero: 'telemetry-split',
        polarity: 'dark',
        material: 'hud',
      },
      homeModules: [
        { type: 'kpi-bar' },
        { type: 'editorial' },
        { type: 'recent', id: 'latest', layout: 'grid', columns: 3, rows: 1 },
      ],
    };
    const widgets: WidgetDesign = {
      components: {
        SiteHeader: 'sidebar-rail',
        SiteFooter: 'compact-bar',
      },
    };

    expect(selectModuleStyleKeys(composition, widgets)).toEqual([
      'base',
      'header-sidebar',
      'footer-variants',
      'hero-classic-pack',
      'home-modules-core',
      'material-skins',
    ]);

    const css = moduleStylesCss(composition, widgets);
    expect(css.length).toBeGreaterThan(0);
    expect(css).not.toContain('.wm-codex-masthead');
    expect(css).not.toContain('data-material="codex"');
  });

  it('includes base surface rules only on home for surface-only configs', () => {
    const composition: Composition = {
      homeModules: [
        { type: 'editorial' },
        { type: 'recent', id: 'f', layout: 'grid', columns: 2, rows: 2, surface: 'contrast' },
      ],
    };

    expect(selectModuleStyleKeys(composition, {}, 'home')).toEqual(['base']);
    expect(moduleStylesCss(composition, {}, 'home')).toContain('[data-surface="contrast"]');
    expect(selectModuleStyleKeys(composition, {}, 'article')).toEqual([]);
    expect(moduleStylesCss(composition, {}, 'article')).toBe('');
    expect(selectModuleStyleKeys(composition, {}, 'category')).toEqual([]);
    expect(selectModuleStyleKeys(composition, {}, 'other')).toEqual([]);
  });

  it('includes .wm-codex-ghost for standalone cta-bar without codex-ledger hero', () => {
    const composition: Composition = {
      homeModules: [{ type: 'cta-bar' }],
    };

    expect(selectModuleStyleKeys(composition, {}, 'home')).toEqual([
      'base',
      'home-modules-codex',
    ]);
    const css = moduleStylesCss(composition, {}, 'home');
    expect(css).toContain('.wm-codex-ghost');
    expect(css).not.toContain('.wm-codex-masthead');
  });

  it('layers CSS slices per pageKind for Codex configurations', () => {
    const composition: Composition = {
      gameIdentity: {
        hero: 'codex-ledger',
        polarity: 'dark',
        material: 'codex',
      },
      homeModules: [
        { type: 'hub-cards' },
        { type: 'asymmetric-desk' },
        { type: 'cta-bar' },
      ],
    };
    const widgets: WidgetDesign = {
      layouts: {
        category: 'db-catalog',
        article: 'db-dossier',
      },
      components: {
        SiteHeader: 'pill-dock',
        SiteFooter: 'atlas-index',
      },
    };

    expect(selectModuleStyleKeys(composition, widgets, 'home')).toEqual([
      'base',
      'header-pilldock',
      'footer-atlas',
      'hero-codex',
      'home-modules-codex',
      'material-codex',
    ]);
    expect(selectModuleStyleKeys(composition, widgets, 'article')).toEqual([
      'base',
      'header-pilldock',
      'footer-atlas',
      'inner-layouts',
      'material-codex',
    ]);
    expect(selectModuleStyleKeys(composition, widgets, 'category')).toEqual([
      'base',
      'header-pilldock',
      'footer-atlas',
      'inner-layouts',
      'material-codex',
    ]);
    expect(selectModuleStyleKeys(composition, widgets, 'other')).toEqual([
      'base',
      'header-pilldock',
      'footer-atlas',
      'material-codex',
    ]);
    expect(moduleStylesCss(composition, widgets, 'article')).toContain('.wm-rail-card');
  });

  it('preserves raw CSS verbatim without broken regex minification', () => {
    const composition: Composition = {
      homeModules: [{ type: 'cta-bar' }],
    };
    const css = moduleStylesCss(composition, {}, 'home');
    const rawBase = readFileSync('src/styles/modules/base.css', 'utf8');
    const rawCodex = readFileSync('src/styles/modules/home-modules-codex.css', 'utf8');
    expect(css).toBe(`${rawBase}\n${rawCodex}`);
    expect(css).toContain('calc(var(--radius) + 0.15rem)');
    expect(css).toContain('\n  .wm-btn-main, .wm-btn-ghost, .wm-codex-ghost,');
  });

  it('includes orphan-free hub-grid balancing rules for 1, 2, 4, and 5 cards', () => {
    const css = readFileSync('src/styles/modules/home-modules-codex.css', 'utf8');
    expect(css).toContain('.wm-hub-grid:has(> :only-child)');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(2):last-child)');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(4):last-child)');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(5):last-child)');
    expect(css).toContain('grid-column: span 2');
    expect(css).toContain('grid-column: span 3');
  });
});
