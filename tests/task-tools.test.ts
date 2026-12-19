import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

function tool(name: string) {
  const source = readFileSync(`src/components/mdx/${name}.astro`, 'utf8');
  const setup = transpileModule(source.split(/^---\r?$/m)[1], { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
  const script = source.split('<script is:inline>')[1].split('</script>')[0];
  return {
    setup: (props: object, expression: string) => runInNewContext(`${setup}\n${expression}`, { Astro: { props } }),
    start: (roots: object[], localStorage?: object) => runInNewContext(script, {
      document: { querySelectorAll: () => roots }, location: { pathname: '/guide/' }, localStorage,
    }),
  };
}
function fixture(nodes: Record<string, unknown>, rows: object[], dataset: object) {
  return { dataset, lang: 'en', querySelector: (selector: string) => nodes[selector], querySelectorAll: () => rows, addEventListener: vi.fn() };
}
const recipe = tool('RecipeCalculator');
const list = tool('TaskChecklist');
const base = { title: 'Craft', ingredients: [{ name: 'Wood', amount: 3 }], yieldPerBatch: 2 };

describe('static task tools', () => {
  it('rounds up whole batches and supports localized overrides', () => {
    expect(recipe.setup({ ...base, initialTarget: 5 }, 'batches')).toBe(3);
    expect(recipe.setup({ ...base, locale: 'fr', labels: { target: 'Quantité' } }, 'copy.target')).toBe('Quantité');
    expect(recipe.setup({ ...base, locale: 'zh-CN' }, 'copy.target')).toBe('目标数量');
    for (const value of [0, -1, 1.5, NaN, Infinity, 1000001, '2']) {
      expect(() => recipe.setup({ ...base, yieldPerBatch: value }, 'batches')).toThrow(/RecipeCalculator/);
      expect(() => recipe.setup({ ...base, ingredients: [{ name: 'A', amount: value }] }, 'batches')).toThrow(/RecipeCalculator/);
    }
  });
  it('rejects blank or ambiguous checklist identities', () => {
    const item = { id: 'a', label: 'Read' };
    for (const items of [[], [item, { ...item, id: ' a ' }], [{ ...item, id: ' ' }]]) {
      expect(() => list.setup({ title: 'Steps', items }, 'copy')).toThrow(/TaskChecklist/);
    }
  });
  it('isolates updates, binds once and clears stale totals on invalid input', () => {
    function calculator() {
      const input = { disabled: true, max: '1000000', valueAsNumber: 5, addEventListener: vi.fn(), setAttribute: vi.fn() };
      const amount = { dataset: { amount: '3' }, textContent: '' };
      const root = fixture({ input, '[data-error]': {}, '[data-batches]': {}, '[data-output]': {} }, [amount], { yield: '2' });
      return { root, input, amount };
    }
    const a = calculator(), b = calculator();
    recipe.start([a.root, b.root]);
    recipe.start([a.root, b.root]);
    expect(a.input.addEventListener).toHaveBeenCalledTimes(1);
    for (const n of [NaN, 0, 0.5, 1000001, 6]) {
      a.input.valueAsNumber = n;
      a.input.addEventListener.mock.calls[0][1]();
      expect(a.amount.textContent).toBe(n === 6 ? '9' : '—');
      expect(b.amount.textContent).toBe('9');
    }
  });
  it('restores only current IDs, resets its own key and tolerates storage failures', () => {
    const box = { value: 'a', checked: false };
    const button = { addEventListener: vi.fn() };
    const warning = { hidden: true }, progress = { value: 0 };
    const root = fixture({ '[data-controls]': { hidden: true }, button, progress, '[data-count]': {}, '[role="alert"]': warning }, [box], { key: 'prep' });
    const storage = { getItem: () => '["gone","a"]', removeItem: vi.fn(), setItem: () => { throw Error('quota'); } };
    list.start([root], storage);
    list.start([root], storage);
    expect(root.addEventListener).toHaveBeenCalledTimes(1);
    expect(progress.value).toBe(1);
    button.addEventListener.mock.calls[0][1]();
    expect(box.checked).toBe(false);
    expect(storage.removeItem).toHaveBeenCalledWith('wiki:checklist:v1:["/guide/","prep"]');
    box.checked = true;
    root.addEventListener.mock.calls[0][1]();
    expect(warning.hidden).toBe(false);
    expect(progress.value).toBe(1);
  });
});