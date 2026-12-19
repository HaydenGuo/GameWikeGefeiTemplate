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

  it('selects only Codex slices and cuts size roughly in half vs legacy 96.4 KB', () => {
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
    expect(css.length).toBeLessThan(50000);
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

  it('includes orphan-free hub-grid balancing rules for 2, 4, and 5 cards', () => {
    const css = readFileSync('src/styles/modules/home-modules-codex.css', 'utf8');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(2):last-child)');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(4):last-child)');
    expect(css).toContain('.wm-hub-grid:has(> :nth-child(5):last-child)');
    expect(css).toContain('grid-column: span 2');
    expect(css).toContain('grid-column: span 3');
  });
});
