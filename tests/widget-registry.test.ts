import { expect, test } from 'vitest';
import { pageLayout, parseWidgetDesign, resolveWidget } from '../src/lib/widget-registry';

const full = {
  layouts: {home:'stacked', category:'db-catalog', article:'wiki-rail'},
  components: {SiteHeader:'glass-bar', QuickStart:'panel', ArticleCover:'framed', TableOfContents:'panel'},
};
test('select independent page layouts and actual component implementations', () => {
  const config = parseWidgetDesign(full);
  expect(pageLayout(config, 'home')).toBe('stacked');
  expect(pageLayout(config, 'category')).toBe('db-catalog');
  expect(pageLayout(config, 'article')).toBe('wiki-rail');
  expect(pageLayout(parseWidgetDesign({layouts:{category:'rows', article:'right-rail'}}), 'category')).toBe('rows');
  const base = () => 'default';
  const wrap = () => 'panel';
  expect(resolveWidget(config, 'SiteHeader', base, {'glass-bar':wrap, 'compact-db':base, 'ink-brand':base})).toBe(wrap);
  expect(resolveWidget(config, 'QuickStart', base, {panel:wrap})).toBe(wrap);
  expect(resolveWidget(config, 'TableOfContents', base, {panel:wrap})).toBe(wrap);
  expect(resolveWidget(config, 'ArticleCover', base, {framed:wrap})).toBe(wrap);
});
test('omitted and explicit defaults keep originals without leaking choices', () => {
  for (const raw of [{}, {layouts:{home:'default'}, components:{QuickStart:'default', SiteHeader:'default'}},
    {layouts:{article:'right-rail'}, components:{ArticleCover:'framed'}}]) {
    const config = parseWidgetDesign(raw);
    expect(pageLayout(config, 'home')).toBeUndefined();
    expect(resolveWidget(config, 'QuickStart', 'original', {panel:'custom'})).toBe('original');
    expect(resolveWidget(config, 'SiteHeader', 'orig-h', {'glass-bar':'g', 'compact-db':'c', 'ink-brand':'i'})).toBe('orig-h');
  }
});
test('reject wrong page, slot, type, inherited names and executable paths', () => {
  for (const raw of [null, [], false, {profile:'field'}, {layouts:null}, {components:[]},
    {layouts:{article:'rows'}}, {layouts:{home:0}}, {components:{ArticleCover:'panel'}},
    {components:{SiteHeader:'floating'}}, {components:{QuickStart:'../Custom.astro'}},
    {components:{constructor:'default'}}, JSON.parse('{"__proto__":{}}'), {components:{Unknown:'default'}}]) {
    expect(() => parseWidgetDesign(raw)).toThrow('Widget design:');
  }
});

import { readFileSync } from 'node:fs';
test('field theme desktop hero grid does not override explicit stacked layout', () => {
  const fieldCss = readFileSync(new URL('../src/styles/field.css', import.meta.url), 'utf8');
  expect(fieldCss).toContain('.home-hero-section:not([data-widget-layout="stacked"])>.grid');
});
