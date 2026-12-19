import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/components/mdx/FieldIndex.astro', import.meta.url), 'utf8');
const [markup, rest] = source.split('<script is:inline>');
const [script, styles] = rest.split('</script>');

// Execute the actual enhancement against isolated, minimal DOM fixtures.
function mount(rows: string[][]) {
  const filters = ['group', 'condition'].map((fieldFilter) => ({ dataset: { fieldFilter }, value: '' }));
  const entries = rows.map(([group, condition]) => ({ dataset: { group, condition }, hidden: false }));
  const count = { textContent: '' };
  const empty = { hidden: true };
  const listeners: Record<string, () => void> = {};
  const listen = (name: string, fn: () => void) => { listeners[name] = fn; };
  const controls = {
    hidden: true,
    addEventListener: listen,
    querySelectorAll: (key: string) => key === '[data-field-filter]' ? filters : [],
    querySelector: (key: string) => key === '[data-field-clear]' ? { addEventListener: listen } : null,
  };
  const nodes: Record<string, unknown> = {
    '[data-field-controls]': controls,
    '[data-field-count]': count,
    '[data-field-empty]': empty,
  };
  const parentElement = {
    querySelector: (key: string) => nodes[key],
    querySelectorAll: (key: string) => key === '[data-field-entry]' ? entries : [],
  };
  runInNewContext(script, { document: { currentScript: { parentElement } } });
  return {
    controls, count, empty, filters,
    visible: () => entries.map((entry) => !entry.hidden),
    clear: () => listeners.click(),
    choose(group: string, condition: string) {
      filters[0].value = group;
      filters[1].value = condition;
      listeners.change();
    },
  };
}

describe('FieldIndex', () => {
  it('ships all answers, steps, optional accessible images and stable links before JS', () => {
    expect(markup).toContain('data-field-controls hidden');
    expect(markup).toMatch(/<article\s+[^>]*data-field-entry[^>]*>/);
    expect(markup).not.toMatch(/<article\s+[^>]*hidden/);
    expect(markup).toContain('id={`${id}--${item.id}`}');
    expect(markup).toContain('href={`#${id}--${item.id}`}');
    expect(markup).toContain('ids.has(item.id)');
    expect(markup).toContain('{item.answer}');
    expect(markup).toContain('<li>{step}</li>');
    expect(markup).toContain('item.image &&');
    expect(markup).toContain('alt={item.image.alt}');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('new Set(items.map');
    expect(source).not.toMatch(/innerHTML|set:html|fetch\(/);
  });

  it('intersects both selectors, handles zero matches and resets only this instance', () => {
    const a = mount([['A & B', 'Day'], ['A & B', 'Night'], ['C', 'Day']]);
    const b = mount([['C', 'Night']]);
    expect(a.controls.hidden).toBe(false);
    expect(a.count.textContent).toBe('3 / 3');
    a.choose('', 'Day');
    expect(a.visible()).toEqual([true, false, true]);
    a.choose('A & B', 'Night');
    expect(a.visible()).toEqual([false, true, false]);
    expect(a.count.textContent).toBe('1 / 3');
    a.choose('C', 'Night');
    expect(a.empty.hidden).toBe(false);
    expect(a.count.textContent).toBe('0 / 3');
    expect(b.visible()).toEqual([true]);
    b.choose('C', '');
    a.clear();
    expect(a.visible()).toEqual([true, true, true]);
    expect(a.filters.map((filter) => filter.value)).toEqual(['', '']);
    expect(a.empty.hidden).toBe(true);
    expect(b.filters[0].value).toBe('C');
  });

  it('does not offer dead controls for an empty collection', () => {
    const index = mount([]);
    expect(index.count.textContent).toBe('0 / 0');
    expect(index.controls.hidden).toBe(true);
    expect(index.empty.hidden).toBe(false);
  });

  it('keeps tactical columns container-dependent and respects hidden entries', () => {
    expect(styles).toContain(':global([data-wiki-design="tactical"])');
    expect(styles).toMatch(/@container\s*\(min-width:[\s\S]*?grid-template-columns:/);
    expect(styles).toContain('min(100%, 19rem)');
    expect(styles).toMatch(/\[hidden\]\s*\{\s*display: none !important/);
  });
});
