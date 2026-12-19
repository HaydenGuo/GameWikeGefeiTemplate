import scales from '../config/radix-scales.json';

// Opaque sRGB steps from Radix Colors; see docs/palettes.md and docs/licenses/radix-colors-MIT.txt.
type Scale = keyof typeof scales;
export type Palette = 'default' | Scale;
export const palettes: readonly Palette[] = Object.freeze(['default' as const, ...Object.keys(scales) as Scale[]]);
export function parsePalette(value: unknown): Palette {
  if (value === undefined) return 'default';
  if (typeof value !== 'string' || !palettes.includes(value as Palette)) {
    throw new Error(`palette must be one of: ${palettes.join(', ')}`);
  }
  return value as Palette;
}

type RGB = [number, number, number];
function rgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
function luminance(color: RGB) {
  const [r, g, b] = color.map(channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: RGB, b: RGB) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// Prefer the most saturated usable step. Move toward ink in discrete sRGB increments.
function readable(from: RGB, ink: RGB, surfaces: RGB[], minimum = 4.6): RGB {
  for (let i = 0; i <= 32; i++) {
    const sample = from.map((v, j) => Math.round(v + (ink[j] - v) * i / 32)) as RGB;
    if (surfaces.every(surface => contrast(sample, surface) >= minimum)) return sample;
  }
  throw new Error('palette: insufficient contrast');
}
// Keep space-separated HSL channels compatible with hsl(var(--token) / alpha).
function hsl(rgb: RGB) {
  const [r, g, b] = rgb.map(channel => channel / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const round = (n: number) => Number(n.toFixed(4));
  return `${round((h * 60 + 360) % 360)} ${round(s * 100)}% ${round(l * 100)}%`;
}

// Non-color primitives inherit profile typography and geometry. New components can
// use the same roles even when the site keeps its original, custom brand.
const primitives = {
  'font-body': 'var(--font-sans)', 'font-title': 'var(--font-heading)',
  'font-code': 'ui-monospace, monospace', 'size-body': '1rem', 'size-caption': '.875rem',
  'size-title': 'clamp(1.25rem, 1rem + 1vw, 2rem)', 'leading-body': '1.6', 'leading-title': '1.2',
  'space-1': '.25rem', 'space-2': '.5rem', 'space-3': '.75rem', 'space-4': '1rem',
  'space-6': '1.5rem', 'space-8': '2rem', 'space-12': '3rem',
  'radius-control': 'var(--radius)', 'radius-panel': 'calc(var(--radius) * 1.5)', 'radius-pill': '9999px',
  'shadow-panel': '0 4px 16px hsl(var(--foreground) / .08)', 'shadow-raised': '0 12px 32px hsl(var(--foreground) / .14)',
  'stroke-width': '1px', 'focus-width': '2px', 'focus-offset': '3px', 'target-size': '2.75rem',
  'duration-fast': '120ms', 'duration-normal': '200ms', 'ease-standard': 'cubic-bezier(.2,0,0,1)',
  'measure-prose': '68ch', 'layer-sticky': '20', 'layer-overlay': '50',
  'surface-page': 'hsl(var(--background))', 'surface-panel': 'hsl(var(--card))',
  'surface-subtle': 'hsl(var(--muted))', 'text-body': 'hsl(var(--foreground))',
  'text-secondary': 'hsl(var(--muted-foreground))', 'text-link': 'hsl(var(--brand-text))',
  'focus-ring': 'hsl(var(--brand-text))', 'action-bg': 'hsl(var(--brand-text))',
  'action-fg': 'hsl(var(--background))', 'action-hover': 'hsl(var(--foreground))',
  'control-border': 'var(--muted-foreground)', 'surface-overlay': 'hsl(var(--background) / .92)',
  'surface-raised': 'hsl(var(--card))', 'text-disabled': 'hsl(var(--muted-foreground))',
  'divider': 'hsl(var(--border))', 'focus-outline': 'var(--focus-width) solid var(--focus-ring)',
};

function colors(name: Scale, mode: 'light' | 'dark') {
  const scale = scales[name][mode].map(rgb);
  const [page, card, muted, , , border, , edge, accent, hover, text, ink] = scale;
  const surfaces = [page, card, muted];
  if (mode === 'dark') surfaces.push([26, 26, 26]);
  const safe = (color: RGB) => hsl(readable(color, ink, surfaces));
  const brand = safe(accent);
  const [hue, saturation] = brand.split(' ');
  const status = (key: Scale) => {
    const ramp = scales[key][mode];
    return hsl(readable(rgb(ramp[10]), rgb(ramp[11]), surfaces));
  };
  return {
    background: hsl(page), foreground: hsl(ink), card: hsl(card), 'card-foreground': hsl(ink),
    muted: hsl(muted), 'muted-foreground': safe(text), border: hsl(border),
    'control-border': hsl(readable(edge, ink, surfaces, 3.1)),
    brand, 'brand-light': hsl(accent), 'brand-text': safe(text), 'brand-h': hue, 'brand-s': saturation,
    'action-bg': 'hsl(var(--brand))', 'action-hover': `hsl(${hsl(readable(hover, ink, surfaces, 5.2))})`,
    'status-success': status('green'), 'status-warning': status('amber'), 'status-danger': status('red'), 'status-info': status('blue'),
    'surface-table-header': 'hsl(var(--muted))', 'surface-table-stripe': 'hsl(var(--card))',
    'surface-table-hover': 'hsl(var(--muted))', 'surface-verdict-bg': 'hsl(var(--muted))',
    'surface-verdict-border': 'hsl(var(--brand-text))',
  };
}
function rule(selector: string, tokens: Record<string, string>) {
  return `${selector}{${Object.entries(tokens).map(([key, value]) => `--${key}:${value};`).join('')}}`;
}
// Use the same component hooks in every profile, including the legacy color mode.
// Keep utility spacing and font-size overrides on individual links intact.
const componentRules = `
html[data-palette] body{font-family:var(--font-body)}
html[data-palette] .home-section-title{font-family:var(--font-title);line-height:var(--leading-title)}
html[data-palette] :is(.btn-primary,.btn-outline,.btn-fab){transition-duration:var(--duration-normal);transition-timing-function:var(--ease-standard)}
html[data-palette] :is(.btn-primary,.btn-outline){border-radius:var(--radius-control)}
html[data-palette] :is(.btn-primary,.btn-fab){min-block-size:var(--target-size)}
html[data-palette] .btn-fab{border-radius:var(--radius-pill);box-shadow:var(--shadow-raised)}
html[data-palette] :is(.btn-primary,.btn-outline,.btn-fab):focus-visible{outline:var(--focus-outline);outline-offset:var(--focus-offset)}
html[data-palette] .seo-verdict-box{padding-block:var(--space-4);padding-inline:calc(var(--space-4) + var(--space-1));border-radius:var(--radius-panel);box-shadow:var(--shadow-panel)}
`;
export function paletteCss(value: unknown): string {
  const name = parsePalette(value);
  const root = `html:root[data-palette="${name}"]`;
  const base = rule(root, primitives) + componentRules + `@media(prefers-reduced-motion:reduce){${root}{--duration-fast:0ms;--duration-normal:0ms}}`;
  if (name === 'default') {
    // Leave the site's original brand, profile colors and gradients untouched.
    const status = (mode: 'light' | 'dark') => ({
      'status-info': hsl(rgb(scales.blue[mode][11])), 'status-success': hsl(rgb(scales.green[mode][11])),
      'status-warning': hsl(rgb(scales.amber[mode][11])), 'status-danger': hsl(rgb(scales.red[mode][11])),
    });
    return base + rule(root, status('light')) + rule(`${root}.dark,${root}.black`, status('dark'));
  }
  return base + rule(`${root}:not(.dark):not(.black)`, colors(name, 'light')) +
    rule(`${root}.dark,${root}.black`, colors(name, 'dark')) +
    `${root}.black{--background:0 0% 0%;--card:0 0% 4%;--muted:0 0% 10%;--border:0 0% 16%}` +
    `${root} body{background-image:none}` +
    `${root} :is(.btn-primary,.btn-fab){background-color:var(--action-bg);color:var(--action-fg)}` +
    `${root} :is(.btn-primary,.btn-fab):hover{background-color:var(--action-hover)}`;
}
