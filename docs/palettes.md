# Design tokens and 30 Radix palettes plus the default

Set `src/config/palette.json` to `{"palette":"blue"}` or `{"palette":"amber"}` and rebuild. Inspect `html[data-palette="blue"]` and `html.dark[data-palette="amber"]`. The existing theme switch owns `.dark` and `.black`. No runtime fetch, client picker or extra package is needed.

`default` is the compatibility choice, not a renamed Radix ramp. It preserves the original brand, surfaces, gradients, button colors and design profile. Shared non-color rules apply in all 31 modes. The 30 Radix options replace colors after the profile CSS; layout, typography and corners follow classic, field or tactical. Set `{"palette":"default"}` to restore site colors.

```text
default gray mauve slate sage olive sand
tomato red ruby crimson pink plum purple violet iris indigo blue cyan teal
jade green grass brown sky mint lime yellow amber orange gold
```

`src/lib/palette.ts` exports `palettes`, `Palette`, `parsePalette(value)` and `paletteCss(value)`. Pass the slug, not the config object. Only `undefined` defaults. Invalid names, casing, whitespace and non-string values fail before CSS generation. Only the selected rules appear in HTML.

## Source and adaptations

Radix Colors, revision [`dbdb85470547c7d34b9001f48fddb08ded335979`](https://github.com/radix-ui/colors/tree/dbdb85470547c7d34b9001f48fddb08ded335979), package metadata 3.0.0. Retain the [original MIT notice](licenses/radix-colors-MIT.txt) with copies. Sources:

- [src/light.ts](https://github.com/radix-ui/colors/blob/dbdb85470547c7d34b9001f48fddb08ded335979/src/light.ts), blob `ee3d9d9ba369900bbd66627c818e9469fba1e9d6`.
- [src/dark.ts](https://github.com/radix-ui/colors/blob/dbdb85470547c7d34b9001f48fddb08ded335979/src/dark.ts), blob `00056442610170f52602fe138674b7f0208b904d`.
- [LICENSE](https://github.com/radix-ui/colors/blob/dbdb85470547c7d34b9001f48fddb08ded335979/LICENSE), blob `442ef3f1d10a50c7997e083c20c345be191a8384`.

`src/config/radix-scales.json` stores actual opaque sRGB values. To reproduce it, for each non-default slug read the `slug` and `slugDark` exports, take keys `slug1` through `slug12` in numeric order into `light` and `dark` arrays. No alpha ramps, P3 scales, artwork, scripts or fonts were copied. Mapping, contrast rules, CSS generation, integration and tests are project code.

| Role | Radix step (1-based) or derivation |
| --- | --- |
| Page, card, muted area, decorative divider | 1, 2, 3, 6 |
| Body and card ink | 12 |
| Control edge | 8 adjusted to at least 3.1:1 |
| Decorative `--brand-light` | 9 unchanged; not for text |
| `--brand`, primary action / hover | 9 / 10 adjusted to 4.6 / 5.2; action text uses page color |
| Links, focus ring and muted ink | 11 adjusted to 4.6 |
| Success, warning, danger and info | Green, amber, red and blue 11 toward their own 12; default uses 12 |
| Table header, stripe, hover, verdict fill and edge | Muted, card, muted, muted and link ink |

Gold uses upstream `gold` and `goldDark` (step 11: `#71624b` and `#cbb99f`). Blue light uses `#fbfdff` for the page, `#e6f4fe` for muted areas and `#0090ff` for decoration. Amber dark uses `#16120c`, `#302008` and `#ffc53d`. Text and actions move toward step 12 in 1/32 sRGB increments until they work on page, card and muted surfaces. OLED retains black surfaces.

## Component contract

- Channels such as `--brand`, `--control-border` and `--status-danger` need `hsl(var(--status-danger))`. Example: `border: var(--stroke-width) solid hsl(var(--control-border))`. Decorative borders are not control edges.
- `--surface-page`, `--surface-panel`, `--surface-subtle`, `--surface-raised`, `--surface-overlay`, `--text-body`, `--text-secondary`, `--text-link`, `--divider`, `--focus-ring` and `--action-bg` / `--action-fg` / `--action-hover` are complete colors. Use `outline: var(--focus-outline); outline-offset: var(--focus-offset)` for keyboard focus.
- Type: `--font-body`, `--font-title`, `--font-code`, `--size-body`, `--size-caption`, `--size-title`, `--leading-body`, `--leading-title`. Spacing: `--space-{1,2,3,4,6,8,12}` in quarter-rem steps; `--target-size` and `--measure-prose` for controls and reading width.
- Shape and depth: `--radius-control`, `--radius-panel`, `--radius-pill`, `--shadow-panel`, `--shadow-raised`, `--layer-sticky`, `--layer-overlay`. Motion: `--duration-fast`, `--duration-normal` and `--ease-standard`; durations become zero under reduced motion. 
### Where the tokens are used

BaseLayout emits rules for the body font, homepage heading type and leading, button corners, transition duration and easing, keyboard focus, primary and floating action target height, floating action shadow, and verdict panel padding, radius and shadow. These rules run even with `default`. Other primitives such as type sizes, prose measure and layer indices are available for opt-in use, not globally imposed.

### Shipping the license

Keep `public/licenses/radix-colors-MIT.txt` byte-identical to `docs/licenses/radix-colors-MIT.txt`. Astro copies the public file to `dist/licenses/radix-colors-MIT.txt`. The GeFei export lists `/licenses/radix-colors-MIT.txt` in `gefeisites/export/asset-paths.json`; ship the listed assets with the export. The post-build test verifies the file and manifest. This notice covers Radix code, not the entire site or its images.

Run `pnpm exec vitest run tests/palette.test.ts`. Tests independently decode emitted HSL, check source steps, role contrast on light/dark/black surfaces for Radix palettes and body/card text on the original default. This does not certify arbitrary fork colors, image overlays, hard-coded colors or every rendered page. Preview long articles, controls and focus states in each profile before release.
