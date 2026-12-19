import type { Composition, Identity } from './home-composition';
import { moduleSingles } from './home-composition';
import type { WidgetDesign } from './widget-registry';

import baseCss from '../styles/modules/base.css?raw';
import headerBarsCss from '../styles/modules/header-bars.css?raw';
import headerSidebarCss from '../styles/modules/header-sidebar.css?raw';
import headerPilldockCss from '../styles/modules/header-pilldock.css?raw';
import footerVariantsCss from '../styles/modules/footer-variants.css?raw';
import footerAtlasCss from '../styles/modules/footer-atlas.css?raw';
import heroClassicPackCss from '../styles/modules/hero-classic-pack.css?raw';
import heroCodexCss from '../styles/modules/hero-codex.css?raw';
import homeModulesCoreCss from '../styles/modules/home-modules-core.css?raw';
import homeModulesCodexCss from '../styles/modules/home-modules-codex.css?raw';
import innerLayoutsCss from '../styles/modules/inner-layouts.css?raw';
import materialSkinsCss from '../styles/modules/material-skins.css?raw';
import materialCodexCss from '../styles/modules/material-codex.css?raw';

const SLICES = {
  base: baseCss,
  'header-bars': headerBarsCss,
  'header-sidebar': headerSidebarCss,
  'header-pilldock': headerPilldockCss,
  'footer-variants': footerVariantsCss,
  'footer-atlas': footerAtlasCss,
  'hero-classic-pack': heroClassicPackCss,
  'hero-codex': heroCodexCss,
  'home-modules-core': homeModulesCoreCss,
  'home-modules-codex': homeModulesCodexCss,
  'inner-layouts': innerLayoutsCss,
  'material-skins': materialSkinsCss,
  'material-codex': materialCodexCss,
} as const;

export type SliceKey = keyof typeof SLICES;

const HEADER_BARS = new Set(['glass-bar', 'compact-db', 'ink-brand']);
const FOOTER_VARIANTS = new Set(['compact-bar', 'editorial-band']);
const CLASSIC_HEROES = new Set([
  'telemetry-split',
  'tool-split',
  'wiki-rail',
  'banner-patch',
  'search-season',
  'wash-kpi',
  'comic-split',
]);
const CORE_MODULES = new Set([
  'kpi-bar',
  'directory-rows',
  'rank-split',
  'tier-lanes',
  'codes-snapshot',
  'roadmap-steps',
  'quick-facts',
  'flagship-fan',
  'rarity-strip',
  'patch-banner',
  'portal-cards',
]);
const CODEX_MODULES = new Set(['hub-cards', 'asymmetric-desk', 'cta-bar']);
const INNER_ARTICLE_LAYOUTS = new Set(['wiki-rail', 'hero-banner', 'db-dossier']);
const CLASSIC_MATERIALS = new Set(['editorial', 'hud', 'ink', 'glass']);
const ALL_MODULE_SINGLES = new Set<string>(moduleSingles);

function hasIdentityConfig(identity?: Identity): boolean {
  if (!identity) return false;
  return Boolean(
    identity.hero ||
      identity.texture ||
      identity.lettering ||
      identity.polarity ||
      identity.fontPair ||
      identity.material,
  );
}

function hasWidgetOverrides(widgets?: WidgetDesign): boolean {
  if (!widgets) return false;
  for (const group of [widgets.layouts, widgets.components]) {
    if (!group) continue;
    for (const value of Object.values(group)) {
      if (value && value !== 'default') return true;
    }
  }
  return false;
}

export function selectModuleStyleKeys(
  composition: Composition,
  widgets: WidgetDesign,
): SliceKey[] {
  const identity = composition.gameIdentity;
  const blocks = composition.homeModules ?? [];
  const hasModuleBlock = blocks.some((b) => ALL_MODULE_SINGLES.has(b.type));

  if (!hasIdentityConfig(identity) && !hasModuleBlock && !hasWidgetOverrides(widgets)) {
    return [];
  }

  const keys: SliceKey[] = ['base'];

  const siteHeader = widgets.components?.SiteHeader;
  if (siteHeader && HEADER_BARS.has(siteHeader)) {
    keys.push('header-bars');
  } else if (siteHeader === 'sidebar-rail') {
    keys.push('header-sidebar');
  } else if (siteHeader === 'pill-dock') {
    keys.push('header-pilldock');
  }

  const siteFooter = widgets.components?.SiteFooter;
  if (siteFooter && FOOTER_VARIANTS.has(siteFooter)) {
    keys.push('footer-variants');
  } else if (siteFooter === 'atlas-index') {
    keys.push('footer-atlas');
  }

  if (identity?.hero && CLASSIC_HEROES.has(identity.hero)) {
    keys.push('hero-classic-pack');
  } else if (identity?.hero === 'codex-ledger') {
    keys.push('hero-codex');
  }

  if (blocks.some((b) => CORE_MODULES.has(b.type))) {
    keys.push('home-modules-core');
  }
  if (blocks.some((b) => CODEX_MODULES.has(b.type))) {
    keys.push('home-modules-codex');
  }

  const categoryLayout = widgets.layouts?.category;
  const articleLayout = widgets.layouts?.article;
  if (categoryLayout === 'db-catalog' || (articleLayout && INNER_ARTICLE_LAYOUTS.has(articleLayout))) {
    keys.push('inner-layouts');
  }

  if (identity?.material && CLASSIC_MATERIALS.has(identity.material)) {
    keys.push('material-skins');
  } else if (identity?.material === 'codex') {
    keys.push('material-codex');
  }

  return keys;
}

function minifyCssSafe(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('')
    .replace(/\s*\{\s*/g, '{')
    .replace(/;\s*\}/g, '}')
    .replace(/\s*\}\s*/g, '}')
    .replace(/,\s+/g, ',')
    .replace(/:\s+/g, ':')
    .replace(/;\s+/g, ';');
}

export function moduleStylesCss(
  composition: Composition,
  widgets: WidgetDesign,
): string {
  const keys = selectModuleStyleKeys(composition, widgets);
  if (keys.length === 0) return '';
  return keys.map((key) => minifyCssSafe(SLICES[key])).join('');
}
