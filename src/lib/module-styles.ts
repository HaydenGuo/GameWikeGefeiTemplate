import type { Composition } from './home-composition';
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
export type PageKind = 'all' | 'home' | 'article' | 'category' | 'other';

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

const cssCache = new Map<string, string>();

export function selectModuleStyleKeys(
  composition: Composition,
  widgets: WidgetDesign,
  pageKind: PageKind = 'all',
): SliceKey[] {
  const identity = composition.gameIdentity;
  const blocks = composition.homeModules ?? [];
  const hasExplicitSurface = Boolean(blocks.some((b) => 'surface' in b && Boolean(b.surface)));

  const includeHome = pageKind === 'all' || pageKind === 'home';
  const includeInner = pageKind === 'all' || pageKind === 'article' || pageKind === 'category';

  const heroKeys: SliceKey[] = [];
  const homeModuleKeys: SliceKey[] = [];
  if (includeHome) {
    if (identity?.hero && CLASSIC_HEROES.has(identity.hero)) {
      heroKeys.push('hero-classic-pack');
    } else if (identity?.hero === 'codex-ledger') {
      heroKeys.push('hero-codex');
    }
    if (blocks.some((b) => CORE_MODULES.has(b.type))) {
      homeModuleKeys.push('home-modules-core');
    }
    if (blocks.some((b) => CODEX_MODULES.has(b.type))) {
      homeModuleKeys.push('home-modules-codex');
    }
  }

  const innerKeys: SliceKey[] = [];
  if (includeInner) {
    const categoryLayout = widgets.layouts?.category;
    const articleLayout = widgets.layouts?.article;
    if (categoryLayout === 'db-catalog' || (articleLayout && INNER_ARTICLE_LAYOUTS.has(articleLayout))) {
      innerKeys.push('inner-layouts');
    }
  }

  const siteHeader = widgets.components?.SiteHeader;
  const headerKeys: SliceKey[] = [];
  if (siteHeader && HEADER_BARS.has(siteHeader)) {
    headerKeys.push('header-bars');
  } else if (siteHeader === 'sidebar-rail') {
    headerKeys.push('header-sidebar');
  } else if (siteHeader === 'pill-dock') {
    headerKeys.push('header-pilldock');
  }

  const siteFooter = widgets.components?.SiteFooter;
  const footerKeys: SliceKey[] = [];
  if (siteFooter && FOOTER_VARIANTS.has(siteFooter)) {
    footerKeys.push('footer-variants');
  } else if (siteFooter === 'atlas-index') {
    footerKeys.push('footer-atlas');
  }

  const materialKeys: SliceKey[] = [];
  if (identity?.material && CLASSIC_MATERIALS.has(identity.material)) {
    materialKeys.push('material-skins');
  } else if (identity?.material === 'codex') {
    materialKeys.push('material-codex');
  }

  const hasGlobalFeature = Boolean(
    identity?.polarity ||
      identity?.fontPair ||
      identity?.material ||
      identity?.texture ||
      identity?.lettering ||
      headerKeys.length > 0 ||
      footerKeys.length > 0,
  );

  const hasHomeLayer =
    includeHome && (heroKeys.length > 0 || homeModuleKeys.length > 0 || hasExplicitSurface);
  const hasInnerLayer = innerKeys.length > 0;

  if (!hasGlobalFeature && !hasHomeLayer && !hasInnerLayer) {
    return [];
  }

  return [
    'base',
    ...headerKeys,
    ...footerKeys,
    ...heroKeys,
    ...homeModuleKeys,
    ...innerKeys,
    ...materialKeys,
  ];
}

export function moduleStylesCss(
  composition: Composition,
  widgets: WidgetDesign,
  pageKind: PageKind = 'all',
): string {
  const keys = selectModuleStyleKeys(composition, widgets, pageKind);
  if (keys.length === 0) return '';
  const cacheKey = keys.join('|');
  const cached = cssCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const joined = keys.map((key) => SLICES[key]).join('\n');
  cssCache.set(cacheKey, joined);
  return joined;
}
