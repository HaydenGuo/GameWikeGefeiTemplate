import { expect, test } from 'vitest';
import { pageLayout, parseWidgetDesign, resolveWidget } from '../src/lib/widget-registry';

const full = {
  layouts: {home:'stacked', category:'rows', article:'right-rail'},
  components: {QuickStart:'panel', ArticleCover:'framed', TableOfContents:'panel'},
};
test('select independent page layouts and actual component implementations', () => {
  const config = parseWidgetDesign(full);
  expect(pageLayout(config, 'home')).toBe('stacked');
  expect(pageLayout(config, 'category')).toBe('rows');
  expect(pageLayout(config, 'article')).toBe('right-rail');
  const base = () => 'default';
  const wrap = () => 'panel';
  expect(resolveWidget(config, 'QuickStart', base, {panel:wrap})).toBe(wrap);
  expect(resolveWidget(config, 'TableOfContents', base, {panel:wrap})).toBe(wrap);
  expect(resolveWidget(config, 'ArticleCover', base, {framed:wrap})).toBe(wrap);
});
test('omitted and explicit defaults keep originals without leaking choices', () => {
  for (const raw of [{}, {layouts:{home:'default'}, components:{QuickStart:'default'}},
    {layouts:{article:'right-rail'}, components:{ArticleCover:'framed'}}]) {
    const config = parseWidgetDesign(raw);
    expect(pageLayout(config, 'home')).toBeUndefined();
    expect(resolveWidget(config, 'QuickStart', 'original', {panel:'custom'})).toBe('original');
  }
});
test('reject wrong page, slot, type, inherited names and executable paths', () => {
  for (const raw of [null, [], false, {profile:'field'}, {layouts:null}, {components:[]},
    {layouts:{article:'rows'}}, {layouts:{home:0}}, {components:{ArticleCover:'panel'}},
    {components:{QuickStart:'../Custom.astro'}}, {components:{constructor:'default'}},
    JSON.parse('{"__proto__":{}}'), {components:{Unknown:'default'}}]) {
    expect(() => parseWidgetDesign(raw)).toThrow('Widget design:');
  }
});
