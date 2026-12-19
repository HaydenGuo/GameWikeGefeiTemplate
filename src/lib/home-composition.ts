export const coreSingles = ['steam','start','decisions','showcase','editorial','popular','explore','closing'] as const;
export const moduleSingles = [
  'kpi-bar','directory-rows','rank-split','tier-lanes','codes-snapshot',
  'roadmap-steps','quick-facts','flagship-fan','rarity-strip','patch-banner','portal-cards',
  'hub-cards','asymmetric-desk','cta-bar',
] as const;
export const singles = [...coreSingles, ...moduleSingles] as const;
export const layouts = ['grid','list','feature','compact','timeline','overlay','poster','bento','stat-grid','badge-feed'] as const;
export const heroes = [
  'split','panorama','dispatch',
  'telemetry-split','tool-split','wiki-rail','banner-patch','search-season','wash-kpi','comic-split',
  'codex-ledger',
] as const;
export const surfaces = ['base','subtle','elevated','contrast','accent-tint'] as const;
export const polarities = ['dark','light'] as const;
export const fontPairs = ['default','tactical','dark-fantasy','cozy-rounded','comic-pop','clean-mono'] as const;
export const materials = ['clean','editorial','hud','ink','glass','codex'] as const;

export type Surface = typeof surfaces[number];
export type Polarity = typeof polarities[number];
export type FontPair = typeof fontPairs[number];
export type Material = typeof materials[number];
export type HeroLayout = typeof heroes[number];
export type SingleType = typeof singles[number];
export type SingleBlock = { type: SingleType; surface?: Surface; title?: string };
export type Feed = {
  type: 'recent'|'category'|'picks';
  id: string;
  layout: typeof layouts[number];
  columns: number;
  rows: number;
  title?: string;
  offset?: number;
  category?: string;
  paths?: string[];
  surface?: Surface;
};
export type Block = SingleBlock | Feed;
export type Identity = {
  hero?: HeroLayout;
  texture?: 'none'|'contours'|'blueprint'|'halftone';
  lettering?: 'poster'|'arcade'|'gothic'|'playful';
  emblem?: string;
  polarity?: Polarity;
  fontPair?: FontPair;
  material?: Material;
};
export type Composition = { homeModules?: Block[]; gameIdentity?: Identity };
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(`Home composition: ${reason}`);
}
function keys(obj: object, allowed: string[]) {
  for (const key of Object.keys(obj)) check(allowed.includes(key), `unexpected ${key}`);
}
export function parseComposition(raw: unknown): Composition {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), 'expected object');
  keys(raw, ['homeModules','gameIdentity']);
  const { homeModules, gameIdentity: identity } = raw as Composition;
  if (identity !== undefined) {
    check(identity && typeof identity === 'object' && !Array.isArray(identity), 'gameIdentity');
    keys(identity, ['hero','texture','lettering','emblem','polarity','fontPair','material']);
    if (identity.hero !== undefined) check((heroes as readonly string[]).includes(identity.hero), 'hero');
    if (identity.texture !== undefined) check(['none','contours','blueprint','halftone'].includes(identity.texture), 'texture');
    if (identity.lettering !== undefined) check(['poster','arcade','gothic','playful'].includes(identity.lettering), 'lettering');
    if (identity.polarity !== undefined) check((polarities as readonly string[]).includes(identity.polarity), 'polarity');
    if (identity.fontPair !== undefined) check((fontPairs as readonly string[]).includes(identity.fontPair), 'fontPair');
    if (identity.material !== undefined) check((materials as readonly string[]).includes(identity.material), 'material');
    if (identity.emblem !== undefined) check(typeof identity.emblem === 'string' && /^\/images\/[a-zA-Z0-9_/-]+\.(svg|webp|png|avif)$/.test(identity.emblem), 'emblem must be a local image');
  }
  if (homeModules === undefined) return raw as Composition;
  check(Array.isArray(homeModules) && homeModules.length > 0 && homeModules.length <= 24, '1–24 blocks');
  const seen = new Set<string>();
  for (const block of homeModules) {
    check(block && typeof block === 'object', 'invalid block');
    if (singles.some(type => type === block.type)) {
      const allowed = (moduleSingles as readonly string[]).includes(block.type)
        ? ['type','surface','title']
        : ['type','surface'];
      keys(block, allowed);
      const sb = block as SingleBlock;
      if (sb.surface !== undefined) check((surfaces as readonly string[]).includes(sb.surface), 'surface');
      if (sb.title !== undefined) check(typeof sb.title === 'string' && sb.title.trim(), 'title');
      check(!seen.has(block.type), `duplicate ${block.type}`);
      seen.add(block.type); continue;
    }
    const b = block as Feed;
    check(['recent','category','picks'].includes(b.type), 'unknown feed');
    keys(b, ['type','id','title','layout','columns','rows','offset','surface', ...(b.type === 'category' ? ['category'] : b.type === 'picks' ? ['paths'] : [])]);
    check(typeof b.id === 'string' && slug.test(b.id) && !seen.has('#'+b.id), 'invalid or duplicate feed id');
    seen.add('#'+b.id);
    check(layouts.includes(b.layout), 'layout');
    if (b.surface !== undefined) check((surfaces as readonly string[]).includes(b.surface), 'surface');
    check(Number.isInteger(b.columns) && b.columns >= 1 && b.columns <= 6 && Number.isInteger(b.rows) && b.rows >= 1 && b.rows <= 10, 'columns 1–6, rows 1–10');
    if (b.offset !== undefined) check(Number.isInteger(b.offset) && b.offset >= 0 && b.offset <= 500, 'offset');
    if (b.title !== undefined) check(typeof b.title === 'string' && b.title.trim(), 'title');
    if (b.type === 'category') check(typeof b.category === 'string' && slug.test(b.category), 'category');
    if (b.type === 'picks') check(Array.isArray(b.paths) && b.paths.length && b.paths.every(path => typeof path === 'string' && /^\/(?:[a-zA-Z0-9_-]+\/){2,}$/.test(path)) && new Set(b.paths).size === b.paths.length, 'unique local article paths');
  }
  check(seen.has('editorial') && homeModules.some(block => 'id' in block), 'retain editorial and at least one article feed');
  return raw as Composition;
}
export function selectArticles<T extends { path: string; category: string; updated: number }>(feed: Feed, pool: T[]): T[] {
  const byPath = new Map(pool.map(entry => [entry.path, entry]));
  const ordered = feed.type === 'picks' ? feed.paths!.flatMap(path => byPath.get(path) ?? []) :
    pool.filter(entry => feed.type === 'recent' || entry.category === feed.category).sort((a,b) => b.updated - a.updated || a.path.localeCompare(b.path));
  const offset = feed.offset ?? 0;
  return ordered.slice(offset, offset + feed.columns * feed.rows);
}

// Resolve once per locale: the guard and SSR must use exactly the same slices.
export function resolveShelves<T extends { path: string; category: string; updated: number }>(
  modules: Block[] | undefined, pool: T[], locale: string,
): Map<string, T[]> {
  const shelves = new Map<string, T[]>();
  if (!modules) return shelves; // Legacy homepage uses getRecentEntries.
  for (const block of modules) {
    if ('id' in block) shelves.set(block.id, selectArticles(block, pool));
  }
  check(!pool.length || [...shelves.values()].some(entries => entries.length > 0),
    `${locale}: no article feed matched ${pool.length} published articles (feeds: ${[...shelves.keys()].join(', ')}); check category, paths and offset`);
  return shelves;
}

export function shelfIds(id: string) {
  return { section: `shelf-${id}`, heading: `heading-shelf-${id}` };
}
