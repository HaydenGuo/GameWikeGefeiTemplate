import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseComposition, resolveShelves, selectArticles, shelfIds, type Feed } from '../src/lib/home-composition';
import { briefToAnswers } from '../scripts/lib/site-brief';
const grid: Feed = {type:'recent',id:'new',columns:3,rows:4,layout:'grid'};
const editorial = {type:'editorial'};
const pool = Array.from({length:35}, (_,i)=>({path:`/items/${i}/`,category:i%2?'items':'bosses',updated:i}));
test('keep rows, offsets, source order, short feeds and curated order independent',()=>{
  expect(selectArticles(grid,pool)).toEqual(pool.slice(23).reverse());
  expect(selectArticles({...grid,columns:4,rows:5,offset:12},pool)).toEqual(pool.slice(3,23).reverse());
  expect(selectArticles({...grid,type:'category',category:'items'},pool).every(a=>a.category==='items')).toBe(true);
  expect(selectArticles({...grid,type:'picks',paths:['/items/1/','/items/4/']},pool)).toEqual([pool[1],pool[4]]);
  expect(selectArticles(grid,pool.slice(0,2))).toHaveLength(2);
  expect(parseComposition({homeModules:[grid,editorial,{...grid,id:'old'}]}).homeModules).toHaveLength(3);
});
test('reject malformed compositions before the first prompt',()=>{
  for (const bad of [{rows:0},{columns:7},{offset:-1},{rows:1.5},{id:'a b'},{layout:'slider'},{type:'category'},{type:'picks',paths:['//other/site/']},{html:'override'}]) {
    expect(()=>briefToAnswers({gameName:'Wiki',domain:'example.com', homeModules:[{...grid,...bad},editorial] as never})).toThrow('Home composition');
  }
  for (const homeModules of [[grid],[editorial],[grid,grid,editorial],[grid,editorial,editorial]]) expect(()=>parseComposition({homeModules})).toThrow();
  expect(()=>parseComposition({gameIdentity:{emblem:'https://example.com/x.svg'}})).toThrow();
});

const missing: Feed[] = [
  {...grid, id:'empty-category', type:'category', category:'weapons'},
  {...grid, id:'missing-pick', type:'picks', paths:['/items/missing/']},
  {...grid, id:'past-end', offset:pool.length},
];
const overview = {type:'editorial'} as const;

test('reject all misses after filtering, manual selection and offset', () => {
  for (const feeds of [...missing.map(feed => [feed]), missing]) {
    const { homeModules } = parseComposition({homeModules:[overview, ...feeds]});
    expect(() => resolveShelves(homeModules, pool, 'en')).toThrow('en: no article feed matched');
  }
});

test('one real match suffices, but only in the current locale', () => {
  const pick: Feed = {...grid, type:'picks', paths:['/items/1/']};
  const modules = [overview, ...missing, pick];
  const shelves = resolveShelves(modules, pool, 'en');
  for (const feed of missing) expect(shelves.get(feed.id)).toEqual([]);
  expect(shelves.get(pick.id)).toEqual([pool[1]]);
  expect(() => resolveShelves(modules, pool.slice(2), 'fr')).toThrow('fr: no article feed matched');
});

test('allow zero published articles and legacy homepages', () => {
  expect(resolveShelves([overview, grid], [], 'en').get(grid.id)).toEqual([]);
  expect(resolveShelves(undefined, pool, 'en').size).toBe(0);
});

test('preserve section anchors without colliding with heading IDs', () => {
  const first = shelfIds('new');
  const second = shelfIds('new-heading');
  expect(second.section).toBe('shelf-new-heading');
  expect(new Set([first.section, first.heading, second.section, second.heading]).size).toBe(4);
});

test('legacy and composed recent links browse all updates, not one category', () => {
  const source = readFileSync(new URL('../src/components/home/HomePage.astro', import.meta.url), 'utf8');
  expect(source).toMatch(/href=\{recentPath\(locale\)\}[^>]*data-home-slot="recent_updates_browse_all"/);
  expect(source).toContain("block.type === 'category' ? listPath(block.category!, locale) : recentPath(locale)");
});

for (const layout of ['grid','list','feature','compact','timeline','overlay','poster'] as const) {
  test(layout + ': layout changes presentation, not filtering, capacity or curated order', () => {
    const recent = {...grid, layout, offset: 1};
    const category: Feed = {...recent, type:'category', category:'items', id:'filtered', columns:4, rows:5};
    const picks: Feed = {...recent, type:'picks', id:'chosen', paths:['/items/0/','/items/2/','/items/7/']};
    const homeModules = [overview, recent, category, picks];
    const parsed = parseComposition({homeModules});
    expect(parsed.homeModules).toEqual(homeModules);
    const result = resolveShelves(parsed.homeModules, pool, 'en');
    expect(result.get('new')).toEqual(pool.slice(22,34).reverse());
    expect(result.get('filtered')).toEqual(pool.filter(x=>x.category==='items').reverse().slice(1));
    expect(result.get('chosen')).toEqual([pool[2],pool[7]]);
  });
}

test('new benchmark-derived heroes, polarity, fontPair, surfaces and functional modules parse strictly', () => {
  const rich = parseComposition({
    gameIdentity: { hero: 'codex-ledger', polarity: 'dark', fontPair: 'dark-fantasy', texture: 'blueprint', material: 'codex' },
    homeModules: [
      { type: 'kpi-bar', surface: 'subtle', title: 'Live Stats' },
      { type: 'directory-rows', surface: 'base' },
      { type: 'rank-split', surface: 'elevated' },
      { type: 'tier-lanes' },
      { type: 'codes-snapshot' },
      { type: 'roadmap-steps' },
      { type: 'quick-facts' },
      { type: 'flagship-fan' },
      { type: 'rarity-strip' },
      { type: 'patch-banner', surface: 'accent-tint' },
      { type: 'portal-cards' },
      { type: 'hub-cards', surface: 'base', title: 'Core Wiki Hubs' },
      { type: 'asymmetric-desk', surface: 'subtle', title: 'Recently Verified' },
      { type: 'cta-bar', surface: 'base' },
      { ...grid, id: 'bento-feed', layout: 'bento', columns: 4, rows: 2, surface: 'contrast' },
      { ...grid, id: 'stat-feed', layout: 'stat-grid', columns: 4, rows: 2 },
      { ...grid, id: 'badge-feed-1', layout: 'badge-feed', columns: 2, rows: 3 },
      editorial,
    ],
  });
  expect(rich.gameIdentity?.hero).toBe('codex-ledger');
  expect(rich.gameIdentity?.polarity).toBe('dark');
  expect(rich.gameIdentity?.fontPair).toBe('dark-fantasy');
  expect(rich.gameIdentity?.material).toBe('codex');
  for (const material of ['clean', 'editorial', 'hud', 'ink', 'glass', 'codex'] as const) {
    expect(parseComposition({ gameIdentity: { material } }).gameIdentity?.material).toBe(material);
  }
  expect(rich.homeModules).toHaveLength(18);
  for (const badId of [
    { hero: 'unknown-hero' },
    { polarity: 'neon' },
    { fontPair: 'comic-sans' },
    { material: 'brutalist-neon' },
  ]) {
    expect(() => parseComposition({ gameIdentity: badId as never })).toThrow('Home composition');
  }
  expect(() => parseComposition({ homeModules: [{ type: 'kpi-bar', surface: 'glossy' } as never, grid, editorial] })).toThrow('Home composition');
  expect(() => parseComposition({ homeModules: [{ type: 'editorial', title: 'no title on core' } as never, grid] })).toThrow('Home composition');
});
