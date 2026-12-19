import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it } from 'vitest';

// Vitest runs without the Astro Vite plugin. Execute the actual prop checks and
// view-model creation, not a second implementation of the validation rules.
function widget(name: string, result: string) {
  const source = readFileSync(new URL(`../src/components/mdx/${name}.astro`, import.meta.url), 'utf8');
  const frontmatter = source.split(/^---\s*$/m)[1];
  const { outputText } = transpileModule(`${frontmatter}\n;${result};`, { compilerOptions: { target: ScriptTarget.ES2022 } });
  return { source, render: (props: unknown) => runInNewContext(outputText, { Astro: { props } }) };
}

const atlas = widget('AtlasMap', 'entries');
const compare = widget('LoadoutCompare', 'rows');
const point = { id: 'camp', name: '营地', x: 0, y: 100 };
const map = { id: 'north', title: '北境', image: '/images/north.webp', alt: '河谷', points: [point] };
const one = { id: 'guard', name: '守卫', gear: { 武器: '剑' } };
const two = { id: 'scout', name: '斥候', gear: { 武器: '弓', 护甲: '皮甲' } };
const builds = { id: 'kit', title: '装备', loadouts: [one, two], labels: { missing: '未列出' } };

describe('AtlasMap', () => {
  it('keeps both coordinate limits and produces stable script-free links', () => {
    expect(atlas.render(map)[0]).toMatchObject({ anchor: 'north-camp', x: 0, y: 100, number: 1 });
    expect(atlas.source).toContain('href={`#${anchor}`}');
    expect(atlas.source).toContain('<li id={anchor}');
    expect(atlas.source).not.toContain('<script');
  });
  it.each([-1, 100.01, NaN, Infinity, '50', null])('rejects coordinate %s', x => {
    expect(() => atlas.render({ ...map, points: [{ ...point, x }] })).toThrow(/point/);
  });
  it.each(['//host/a.png', '/a/../b.png', '/a\\b.png', '/a%20b.png', 'https://host/a.jpg', '/a.html'])('rejects image %s', image => {
    expect(() => atlas.render({ ...map, image })).toThrow(/image/);
  });
  it('requires a usable map and unique links', () => {
    for (const props of [{ points: [] }, { alt: ' ' }, { id: 'a b' }, { points: [point, point] }]) {
      expect(() => atlas.render({ ...map, ...props })).toThrow(/AtlasMap/);
    }
  });
});

describe('LoadoutCompare', () => {
  it('renders every slot in encounter order with localized missing cells', () => {
    expect(compare.render(builds)).toEqual([
      { slot: '武器', cells: ['剑', '弓'] }, { slot: '护甲', cells: ['未列出', '皮甲'] },
    ]);
    expect(compare.source).toContain('data-controls hidden');
    expect(compare.source).toContain('<th scope="row">{slot}</th>');
    expect(compare.source).toContain('cells.map((cell) => <td>{cell}</td>)');
  });
  it('rejects incomplete, duplicate or malformed builds', () => {
    for (const loadouts of [[one], [one, one], ...[{}, null, ['x'], { x: ' ' }, { x: 1 }].map(gear => [one, { ...two, gear }])]) {
      expect(() => compare.render({ ...builds, loadouts })).toThrow(/LoadoutCompare/);
    }
  });
});
