import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paletteCss, palettes, parsePalette } from '../src/lib/palette';
import scales from '../src/config/radix-scales.json';

// Independent inverse conversion: check the actual CSS channels, not generator internals.
function rgb(value: string) {
  const [h, s, l] = value.replace(/%/g, '').split(/\s+/).map(Number);
  const light = l / 100, a = (s / 100) * Math.min(light, 1 - light);
  return [0, 8, 4].map(n => {
    const k = (n + h / 30) % 12;
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  });
}
function hex(value: string) {
  return '#' + rgb(value).map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
}
function lum(value: string) {
  const [r, g, b] = rgb(value).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function ratio(a: string, b: string) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
function tokens(block: string): Record<string, string> {
  return Object.fromEntries(Array.from(block.matchAll(/--([\w-]+):\s*([^;{}]+);/g), m => [m[1], m[2]]));
}
const globals = readFileSync('src/styles/globals.css', 'utf8');
describe('palette contract', () => {
  it('accepts only exact names and leaves profile colors alone by default', () => {
    expect(palettes).toEqual('default gray mauve slate sage olive sand tomato red ruby crimson pink plum purple violet iris indigo blue cyan teal jade green grass brown sky mint lime yellow amber orange'.split(' '));
    expect(parsePalette(undefined)).toBe('default');
    for (const invalid of [null, '', 'Blue', ' blue', 'constructor', '__proto__', {}, false, 'x"}body{']) {
      expect(() => paletteCss(invalid)).toThrow(/palette/);
    }
    expect(paletteCss('default')).not.toMatch(/--(?:background|brand|foreground|card|radius):/);
    const layout = readFileSync('src/components/layout/BaseLayout.astro', 'utf8');
    expect(layout).toContain('data-palette={palette}');
    expect(layout.indexOf('set:html={paletteStyle}')).toBeGreaterThan(layout.indexOf('set:html={designStyle}'));
    expect(scales.blue.light[8]).toBe('#0090ff');
    expect(scales.amber.dark[10]).toBe('#ffca16');
  });
  it.each(palettes)('%s has semantic primitives and reduced motion', name => {
    const css = paletteCss(name);
    for (const key of ['font-body','size-title','space-4','radius-panel','shadow-panel','focus-ring','target-size','duration-normal','layer-overlay','status-info']) {
      expect(css).toContain(`--${key}:`);
    }
    expect(css).toContain('prefers-reduced-motion:reduce');
    expect(css).not.toMatch(/NaN|undefined|Infinity/);
  });
  for (const mode of ['light', 'dark'] as const) {
    it.each(palettes)(`%s ${mode}: rendered channels and contrast`, name => {
      const css = paletteCss(name);
      if (name === 'default') {
        const selector = mode === 'light' ? ':root {' : '.dark {';
        const t = tokens(globals.split(selector).slice(1).map(block => block.split('}')[0]).join('\n'));
        expect(ratio(t.foreground, t.background)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t['card-foreground'], t.card)).toBeGreaterThanOrEqual(4.5);
        return;
      }
      const marker = mode === 'light' ? ':not(.dark):not(.black){' : `.dark,html:root[data-palette="${name}"].black{`;
      const t = tokens(css.split(marker)[1].split('}')[0]);
      const ramp = scales[name][mode];
      expect(ramp).toHaveLength(12);
      for (const c of ramp) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect([t.background, t.card, t.muted, t.border, t['brand-light'], t.foreground].map(hex)).toEqual([0, 1, 2, 5, 8, 11].map(i => ramp[i]));
      const hover = t['action-hover'].slice(4, -1);
      const surfaces = [t.background, t.card, t.muted];
      if (mode === 'dark') surfaces.push('0 0% 0%', '0 0% 4%', '0 0% 10%');
      for (const surface of surfaces) {
        for (const key of ['foreground', 'card-foreground', 'muted-foreground', 'brand-text', 'brand', 'status-info', 'status-success', 'status-warning', 'status-danger']) {
          expect(ratio(t[key], surface), `${key} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(ratio(hover, surface)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t['control-border'], surface)).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
