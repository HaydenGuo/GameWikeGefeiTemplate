/**
 * apply-template.ts
 *
 * Interactive CLI that automates the base config changes described in
 * docs/apply-template.md (site.ts, navigation.ts, globals.css, routing.ts).
 *
 *   pnpm apply-template                   interactive: prompts for game metadata, theme color,
 *                               locales, and categories; rewrites the config files
 *                               (site.ts, navigation.ts, globals.css, routing.ts,
 *                               ui.ts, locales/*.json, manifest.json), clears
 *                               demo content (src/content/wiki/* MDX), and removes
 *                               the project landing page + in-site docs center
 *                               (/landing, /landing/docs) and its assets
 *                               (public/images/showcase/, wechat QR) — not
 *                               needed by fork users; docs/handbook markdown
 *                               is kept as repo docs.
 *   pnpm apply-template --dry-run         print every planned change, write nothing.
 *   pnpm apply-template --no-clear-content  keep demo MDX files in place.
 *   pnpm apply-template --keep-landing      keep the project landing page (/landing).
 *   pnpm apply-template --answers answers.json  non-interactive: JSON array of
 *                               raw answers, one per prompt in order ("" = enter
 *                               = default). For CI and scripted runs.
 *
 * What this does NOT do (left for the user, see docs/apply-template.md):
 *   - Homepage modules (home.hero / start / explore / faq in locales)
 *   - Article MDX + nav/overview labels per category
 *   - Translation of non-English locale JSON
 *   - generate game-specific brand artwork (see docs/brand-mark-workflow.md)
 *   - homepage Hero artwork (replace public/images/hero.webp when ready)
 *
 * Conventions match scripts/new-post.ts: only node builtins, LinePrompt
 * (scripts/lib/prompt.ts) for input, regex-read of config files,
 * emoji-prefixed console output.
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createLinePrompt, type LinePrompt } from './lib/prompt';
import {
  DEMO_ARTICLE_IMAGES,
  DEMO_LOCALES,
  isDemoLocaleContent,
  rewriteLocaleJson,
  rewriteSiteTs as rewriteSiteTsBlock,
  rewriteEnvExample,
  slugify,
  inferNavigationProfile,
  mergeNavigationItems,
  readUtilityNavigationItems,
  orderCategories,
  type SkinInput,
} from './lib/apply-rewrites';
import { applyBriefExtras, briefToAnswers, type SiteBrief } from './lib/site-brief';

const ROOT = process.cwd();
const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run') || ARGS.includes('-n');
const KEEP_CONTENT = ARGS.includes('--no-clear-content');
const KEEP_LANDING = ARGS.includes('--keep-landing');

// The template owns this navigation vocabulary and order. Fork setup may
// enable a subset for a game, but it must not invent categories or reorder the
// information architecture (the three-place content/config contract depends
// on these stable keys).
const FIXED_NAVIGATION = [
  { key: 'guides', icon: 'lucide:book-open', label: 'Guides', description: 'how to play, progress, and complete tasks' },
  { key: 'builds', icon: 'lucide:workflow', label: 'Builds', description: 'recommended character, skill, team, or loadout setups' },
  { key: 'items', icon: 'lucide:package', label: 'Items', description: 'weapons, armor, materials, consumables, and collectibles' },
  { key: 'maps', icon: 'lucide:map', label: 'Maps', description: 'locations, routes, points of interest, and map coordinates' },
  { key: 'bosses', icon: 'lucide:swords', label: 'Bosses', description: 'boss data, mechanics, weaknesses, drops, and strategies' },
  { key: 'tier-list', icon: 'lucide:bar-chart-3', label: 'Tier List', description: 'version-specific rankings with enough data to compare options' },
  { key: 'news', icon: 'lucide:newspaper', label: 'News', description: 'official announcements, patches, events, and release updates' },
  { key: 'codes', icon: 'lucide:gift', label: 'Codes', description: 'redeemable codes, rewards, expiry dates, and redemption steps' },
] as const;

// --answers <file> (or --answers=<file>): non-interactive mode for CI and
// scripted runs. The file is a JSON array of raw answers, one per prompt, in
// the exact order the CLI asks them ("" = press enter, i.e. the default).
// Walks the SAME ask/askBool code path — only the answer source changes.
const answersIdx = ARGS.indexOf('--answers');
const ANSWERS_FILE =
  answersIdx >= 0 ? ARGS[answersIdx + 1] : ARGS.find((a) => a.startsWith('--answers='))?.split('=').slice(1).join('=');
const configIdx = ARGS.indexOf('--config');
const CONFIG_FILE =
  configIdx >= 0 ? ARGS[configIdx + 1] : ARGS.find((a) => a.startsWith('--config='))?.split('=').slice(1).join('=');
if (ANSWERS_FILE && CONFIG_FILE) {
  console.error('❌ Pass either --answers or --config, not both.');
  process.exit(1);
}
let scripted: string[] | null = null;
let siteBrief: SiteBrief | null = null;
if (ANSWERS_FILE) {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.resolve(ROOT, ANSWERS_FILE), 'utf8'));
  if (!Array.isArray(parsed) || parsed.some((a) => typeof a !== 'string')) {
    console.error('❌ --answers file must be a JSON array of strings (one per prompt, in order).');
    process.exit(1);
  }
  scripted = parsed as string[];
} else if (CONFIG_FILE) {
  siteBrief = JSON.parse(fs.readFileSync(path.resolve(ROOT, CONFIG_FILE), 'utf8')) as SiteBrief;
  scripted = briefToAnswers(siteBrief, {
    dryRun: DRY_RUN,
    keepContent: KEEP_CONTENT,
    keepLanding: KEEP_LANDING,
  });
}

/**
 * Consume the next scripted answer. Empty string means "pressed enter" —
 * ask/askBool apply their own fallbacks, so return the raw value.
 */
function takeScriptedAnswer(question: string): string {
  if (!scripted || scripted.length === 0) {
    console.error(`❌ Ran out of scripted answers at prompt: "${question}" — the CLI has more prompts than the answers file has entries.`);
    process.exit(1);
  }
  const answer = scripted.shift() as string;
  console.log(`${question}: ${answer === '' ? '(enter)' : answer}`);
  return answer.trim();
}

// Leftover answers mean the file no longer matches the prompt sequence (a
// prompt was added or removed upstream). Fail before any write so callers
// cannot mistake a partially configured site for a successful setup.
function failOnLeftoverAnswers(): void {
  if (scripted && scripted.length > 0) {
    throw new Error(`${scripted.length} scripted answer(s) left over — the answers file has MORE entries than the CLI has prompts. Update the file to match the prompt order.`);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const REL = (p: string) => path.relative(ROOT, p);
const read = (p: string) => fs.readFileSync(path.resolve(ROOT, p), 'utf8');
const write = (p: string, content: string) => {
  if (DRY_RUN) {
    console.log(`   ${dim('~')} would write ${REL(p)}`);
    return;
  }
  fs.writeFileSync(path.resolve(ROOT, p), content, 'utf8');
};

/** Convert #rrggbb → "H S% L%" (space-separated, no hsl() wrapper, as globals.css expects). */
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = hex.replace('#', '').match(/^([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!m) {
    console.error(`❌ Invalid hex color "${hex}". Expected #rgb or #rrggbb.`);
    process.exit(1);
  }
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let s = 0;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        hue = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        hue = (b - r) / d + 2;
        break;
      default:
        hue = (r - g) / d + 4;
    }
    hue *= 60;
  }
  return {
    h: Math.round(hue),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

const hslStr = (c: { h: number; s: number; l: number }, lOffset: number) =>
  `${c.h} ${c.s}% ${Math.max(0, Math.min(100, c.l + lOffset))}%`;

/** HSL → #rrggbb (for manifest theme_color). */
function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const v = l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Dim a string for dry-run output (ANSI escape; no chalk dependency). */
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

async function ask(rl: LinePrompt, question: string, fallback?: string): Promise<string> {
  const suffix = fallback !== undefined ? ` [${fallback}]: ` : ': ';
  const answer = scripted
    ? takeScriptedAnswer(question)
    : (await rl.ask(question + suffix)).trim();
  return answer || (fallback ?? '');
}

async function askBool(rl: LinePrompt, question: string, fallback = false): Promise<boolean> {
  const answer = scripted
    ? takeScriptedAnswer(question)
    : (await rl.ask(`${question} [${fallback ? 'Y/n' : 'y/N'}]: `)).trim().toLowerCase();
  if (!answer) return fallback;
  return answer === 'y' || answer === 'yes';
}

// ---------------------------------------------------------------------------
// Rewriters
// ---------------------------------------------------------------------------

function rewriteSiteTs(input: SkinInput): string {
  // Rewrite the `site` object literal only. Everything else in the file stays.
  // Pure block rewrite lives in lib/apply-rewrites.ts (escaping + $-safe
  // function replacer, unit-tested); this wrapper owns the IO + failure gate.
  const filePath = 'src/config/site.ts';
  const rewritten = rewriteSiteTsBlock(read(filePath), input);
  if (rewritten === null) {
    console.error(`❌ Could not find site object in ${filePath}. Aborting (file untouched).`);
    process.exit(1);
  }
  return rewritten;
}

function rewriteNavigationTs(input: SkinInput): string {
  const filePath = 'src/config/navigation.ts';
  const src = read(filePath);
  const items = mergeNavigationItems(
    input.categories,
    input.utilityNavigationItems,
    input.navigationProfile,
  )
    .map(
      (item) =>
        `  { key: '${item.key}', path: '${item.path}', icon: '${item.icon}', isContentType: ${item.isContentType}, order: ${item.order} }`,
    )
    .join(',\n');
  const newArray = `export const NAVIGATION_CONFIG: NavigationItem[] = [\n${items},\n];`;
  const navRe = /export const NAVIGATION_CONFIG: NavigationItem\[\] = \[[\s\S]*?\];/;
  if (!navRe.test(src)) {
    console.error(`❌ Could not find NAVIGATION_CONFIG in ${filePath}. Aborting.`);
    process.exit(1);
  }
  // Function replacer everywhere: string-mode replace would expand `$&`-style
  // sequences from user input into the rewritten file.
  return src.replace(navRe, () => newArray);
}

function rewriteGlobalsCss(input: SkinInput): string {
  const filePath = 'src/styles/globals.css';
  const src = read(filePath);
  const c = hexToHsl(input.themeHex);
  // Light: full saturation, l=52%. Light variant: +10% lightness.
  // Dark: -5% lightness, -5% saturation. Dark-light: dark + 10%.
  const lightMain = hslStr(c, 0);
  const lightAlt = hslStr(c, 10);
  const darkMain = `${c.h} ${Math.max(0, c.s - 5)}% ${Math.max(0, c.l - 4)}%`;
  const darkAlt = `${c.h} ${Math.max(0, c.s - 5)}% ${Math.max(0, c.l - 4 + 10)}%`;

  // Replace ONLY the 4 --brand / --brand-light value lines, line-wise, so the
  // rewrite still works if the user has added custom variables or changed
  // indentation inside :root / .dark (previous whole-block regex broke then).
  const lines = src.split('\n');
  let block: 'root' | 'dark' | null = null;
  let replaced = 0;
  const out = lines.map((line) => {
    if (/^\s*:root\s*\{/.test(line)) block = 'root';
    else if (/^\s*\.dark\s*\{/.test(line)) block = 'dark';
    else if (block && /^\s*\}/.test(line)) block = null;
    else if (block === 'root' && /^\s*--brand:/.test(line)) {
      replaced++;
      return line.replace(/(--brand:\s*)[^;]+;/, `$1${lightMain};`);
    } else if (block === 'root' && /^\s*--brand-light:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-light:\s*)[^;]+;/, `$1${lightAlt};`);
    } else if (block === 'root' && /^\s*--brand-h:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-h:\s*)[^;]+;/, `$1${c.h};`);
    } else if (block === 'root' && /^\s*--brand-s:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-s:\s*)[^;]+;/, `$1${c.s}%;`);
    } else if (block === 'dark' && /^\s*--brand:/.test(line)) {
      replaced++;
      return line.replace(/(--brand:\s*)[^;]+;/, `$1${darkMain};`);
    } else if (block === 'dark' && /^\s*--brand-light:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-light:\s*)[^;]+;/, `$1${darkAlt};`);
    } else if (block === 'dark' && /^\s*--brand-h:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-h:\s*)[^;]+;/, `$1${c.h};`);
    } else if (block === 'dark' && /^\s*--brand-s:/.test(line)) {
      replaced++;
      return line.replace(/(--brand-s:\s*)[^;]+;/, `$1${Math.max(0, c.s - 5)}%;`);
    }
    return line;
  });
  if (replaced < 6) {
    console.error(
      `❌ Expected 6+ --brand/--brand-light/--brand-h/--brand-s lines in ${filePath}, found ${replaced}. Aborting.`,
    );
    process.exit(1);
  }
  return out.join('\n');
}

function rewriteRoutingTs(input: SkinInput): string {
  const filePath = 'src/i18n/routing.ts';
  const src = read(filePath);
  // Escape for a single-quoted TS literal: locale keys come from user input
  // (slugify's `|| raw` fallback can pass unusual characters through).
  const ts = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const locs = input.locales.map((l) => `'${ts(l)}'`).join(', ');
  const newArray = `export const locales = [${locs}] as const;`;
  // Build LOCALE_LABELS with English defaults for unknown locales.
  const KNOWN: Record<string, string> = {
    en: 'English',
    ja: '日本語',
    zh: '中文',
    ko: '한국어',
    es: 'Español',
    pt: 'Português',
    ru: 'Русский',
    fr: 'Français',
    de: 'Deutsch',
  };
  const labels = input.locales
    .map((l) => `  ${l}: '${ts(KNOWN[l] ?? l)}'`)
    .join(',\n');
  const newLabels = `export const LOCALE_LABELS: Record<Locale, string> = {\n${labels},\n};`;
  const localesRe = /export const locales = \[[\s\S]*?\] as const;/;
  const labelsRe = /export const LOCALE_LABELS: Record<Locale, string> = \{[\s\S]*?\};/;
  if (!localesRe.test(src) || !labelsRe.test(src)) {
    console.error(`❌ Could not locate locales/LOCALE_LABELS blocks in ${filePath}. Aborting.`);
    process.exit(1);
  }
  let updated = src.replace(localesRe, () => newArray);
  updated = updated.replace(labelsRe, () => newLabels);
  return updated;
}

function rewriteUiTs(input: SkinInput): string {
  const filePath = 'src/i18n/ui.ts';
  const src = read(filePath);
  // Two separate edits:
  //   (a) the contiguous block of `import <loc> from '~/locales/<loc>.json';` lines
  //   (b) the `const messages = { ... }` map entries
  // The `import { defaultLocale, ... } from './routing'` line sits between them
  // and must NOT be touched.
  const imports = input.locales
    .map((l) => `import ${l} from '~/locales/${l}.json';`)
    .join('\n');
  const messagesEntries = input.locales
    .map((l) => `  ${l}: ${l} as Record<string, unknown>,`)
    .join('\n');
  // (a) locale-JSON import block: one or more `import X from '~/locales/X.json';` lines.
  const importBlockRe = /(?:import \w+ from '~\/locales\/\w+\.json';\r?\n)+/;
  // (b) messages map: from `const messages` through the closing `};`.
  // ui.ts intentionally allows partial locale coverage; keep the rewrite
  // compatible with both the current Partial<Record<...>> shape and older
  // checkouts that used Record<...>.
  const messagesRe = /const messages: (?:Partial<)?Record<Locale, Record<string, unknown>>>? = \{[\s\S]*?\};/;
  if (!importBlockRe.test(src) || !messagesRe.test(src)) {
    console.error(`❌ Could not rewrite locale imports in ${filePath}. Aborting.`);
    process.exit(1);
  }
  let updated = src.replace(importBlockRe, () => `${imports}\n`);
  updated = updated.replace(
    messagesRe,
    () => `const messages: Partial<Record<Locale, Record<string, unknown>>> = {\n${messagesEntries}\n};`,
  );
  return updated;
}

function rewriteManifest(input: SkinInput): string {
  const filePath = 'public/manifest.json';
  const src = read(filePath);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(src);
  } catch {
    console.error(`❌ Invalid JSON in ${filePath}.`);
    process.exit(1);
  }
  obj.name = `${input.gameName} Wiki`;
  obj.short_name = input.shortName;
  obj.description = input.description;
  const c = hexToHsl(input.themeHex);
  obj.theme_color = hslToHex(c.h, c.s, c.l);
  return JSON.stringify(obj, null, 2) + '\n';
}

function clearDemoContent(categories: { key: string }[]) {
  const base = path.resolve(ROOT, 'src/content/wiki');
  if (!fs.existsSync(base)) return 0;
  let removed = 0;
  const chosen = new Set(categories.map((c) => c.key));
  for (const localeDir of fs.readdirSync(base)) {
    const localePath = path.join(base, localeDir);
    const stat = fs.statSync(localePath);
    if (!stat.isDirectory()) continue;
    for (const catDir of fs.readdirSync(localePath)) {
      const catPath = path.join(localePath, catDir);
      if (!fs.statSync(catPath).isDirectory()) continue;
      for (const file of fs.readdirSync(catPath)) {
        if (file.endsWith('.mdx') || file.endsWith('.md')) {
          if (!DRY_RUN) fs.unlinkSync(path.join(catPath, file));
          removed++;
        }
      }
      // Prune category dirs that are now empty AND not chosen — a leftover
      // empty dir is an unreachable category (template-audit flags it) and
      // invites creating articles for a nav that doesn't link it.
      if (!chosen.has(catDir) && !DRY_RUN && fs.readdirSync(catPath).length === 0) {
        fs.rmdirSync(catPath);
      }
    }
  }
  removed += clearDemoAssets();
  return removed;
}

function clearDemoAssets() {
  let removed = 0;
  // By-name only: src/assets/articles/ is
  // where content-format.md tells fork authors to drop their own inline
  // card images — a wholesale rm -rf here would destroy that work on a
  // re-run. Demo dirs are only ever emptied of demo-named files.
  for (const [dir, demoFiles] of [['src/assets/articles', DEMO_ARTICLE_IMAGES]] as const) {
    const dirPath = path.resolve(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of fs.readdirSync(dirPath)) {
      if (!demoFiles.includes(file)) continue;
      if (!DRY_RUN) fs.unlinkSync(path.join(dirPath, file));
      removed++;
    }
  }
  return removed;
}

/**
 * After clearing demo content, drop one scaffold article per chosen category
 * (English) so the site builds and list pages aren't empty. The scaffold
 * passes schema validation (description ≥ 40 chars) out of the box.
 */
function scaffoldContent(categories: { key: string }[]): number {
  const enBase = path.resolve(ROOT, 'src/content/wiki/en');
  // "tier-list" → "Tier List", so scaffold titles read naturally.
  const titleCase = (key: string) =>
    key
      .split(/[-_]/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  let created = 0;
  for (const { key } of categories) {
    const dir = path.join(enBase, key);
    if (!DRY_RUN) fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'getting-started.mdx');
    if (!DRY_RUN && !fs.existsSync(file)) {
      fs.writeFileSync(
        file,
        `---
title: "Getting Started with ${titleCase(key)} Guide"
description: "A starter article for the ${key} category. Replace this scaffold with your real ${key} content — keep the description between 40 and 165 characters for SEO."
summary: "This starter article explains the first useful steps for the ${key} category. Replace it with a direct player answer before publishing."
category: "${key}"
date: ${new Date().toISOString().slice(0, 10)}
tags: []
---

![${titleCase(key)} guide cover](/images/hero.webp)

## First section — write question-shaped headings

Replace this scaffold with your article. Remember: no H1 in the body (it is
rendered from the frontmatter title), and start each section with a direct
40-60 word answer for AI search engines.
`,
        'utf8',
      );
      created++;
    }
  }
  return created;
}

/**
 * Files/dirs that make up the project landing page (/landing) and its in-site
 * docs center (/landing/docs + /zh/landing/docs).
 * Fork users don't need these routes — they are about the GameWikiSoleTemplate project
 * itself, not their game wiki. The CLI removes them automatically.
 *
 * NOTE: docs/handbook/ (the handbook markdown SOURCE) is deliberately NOT in
 * this list — the learning manual's SOPs and AI prompts stay useful to fork
 * users as repo docs; only the landing ROUTES above are removed. The handbook
 * collection in src/content.config.ts becomes an unloaded leftover (its glob
 * base still exists), which builds cleanly.
 *
 * Directory counts in removeLandingPage() are top-level entries (approximate).
 */
const LANDING_PATHS = [
  'src/components/landing', // directory (16 components incl. docs hub/chapter/nav/comparison)
  'src/config/landing.ts',
  'src/pages/landing.astro', // file — coexists with the src/pages/landing/ dir
  'src/pages/landing', // directory (docs hub + chapter routes)
  'src/pages/zh/landing.astro', // file — coexists with the src/pages/zh/landing/ dir
  'src/pages/zh/landing', // directory (zh docs routes)
  'public/images/showcase', // directory (demo screenshots + community site screenshots — landing only)
  'public/images/wechat-qr.jpg', // maintainer's personal QR — not needed by forks
];

function removeLandingPage(): number {
  let removed = 0;
  for (const rel of LANDING_PATHS) {
    const abs = path.resolve(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      // Count entries before deletion: reading the directory after rmSync()
      // throws ENOENT in non-dry-run mode.
      removed += fs.readdirSync(abs).length;
      if (!DRY_RUN) fs.rmSync(abs, { recursive: true, force: true });
    } else {
      if (!DRY_RUN) fs.unlinkSync(abs);
      removed++;
    }
  }
  // Also disable the demo header's "back to landing" link so the removal is
  // complete (the flag lives in project.ts, which survives this CLI).
  const projectPath = path.resolve(ROOT, 'src/config/project.ts');
  if (fs.existsSync(projectPath)) {
    const src = read('src/config/project.ts');
    const flipped = src.replace('landingLinkEnabled = true', 'landingLinkEnabled = false');
    if (flipped !== src) {
      if (!DRY_RUN) fs.writeFileSync(projectPath, flipped, 'utf8');
      removed++;
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(
    `\n🎨 GameWikiSoleTemplate apply-template CLI — base config (metadata, theme, nav, locales)${DRY_RUN ? ' [DRY RUN]' : ''}\n`,
  );

  const rl = createLinePrompt();

  // --- Collect inputs -----------------------------------------------------
  console.log('━'.repeat(60));
  console.log('Game identity');
  console.log('━'.repeat(60));
  const gameName = await ask(rl, 'Full game name', 'Anvil Quest');
  const shortNameDefault = gameName.split(' ').map((w) => w[0]).join('').slice(0, 4).toUpperCase() + ' Wiki';
  const shortName = await ask(rl, 'Short name (PWA / mobile)', shortNameDefault);
  const domain = await ask(rl, 'Domain (no protocol)', 'your-game-wiki.example');
  const tagline = await ask(rl, 'Hero tagline', `Your home for everything ${gameName}`);
  const description = await ask(
    rl,
    'Site description (SEO, 40-165 chars)',
    `Complete ${gameName} wiki with guides, codes, tier lists, and tips. Every page carries a last-verified date.`,
  );
  const legalNotice = await ask(
    rl,
    'Legal / copyright notice',
    `${gameName} Wiki is a fan-made community site. Not affiliated with or endorsed by the game developer.`,
  );
  const officialUrl = await ask(rl, 'Official game URL', 'https://example.com');

  console.log('\n' + '━'.repeat(60));
  console.log('Theme color');
  console.log('━'.repeat(60));
  const themeHex = await ask(rl, 'Theme color (#rrggbb)', '#f97316');
  const preview = hexToHsl(themeHex);
  console.log(`   → ${themeHex} = HSL(${preview.h}, ${preview.s}%, ${preview.l}%)`);

  console.log('\n' + '━'.repeat(60));
  console.log('Game metadata');
  console.log('━'.repeat(60));
  const platform = await ask(rl, 'Platform', 'Roblox');
  const developer = await ask(rl, 'Developer / studio', 'Forge Studios');
  const genre = await ask(rl, 'Genre', 'Fantasy RPG');
  const navigationProfile = inferNavigationProfile(genre);
  console.log(`   → Navigation profile: ${navigationProfile} (edit src/config/site.ts after initialization if needed)`);
  const releaseDate = await ask(rl, 'Release date (ISO, optional)', '');
  const steamAppIdInput = await ask(rl, 'Steam App ID (optional; leave blank to disable live Steam stats and deals)', '');
  const steamAppId = steamAppIdInput ? Number(steamAppIdInput) : undefined;
  if (steamAppIdInput && (!Number.isSafeInteger(steamAppId) || Number(steamAppId) <= 0)) {
    console.error('❌ Steam App ID must be a positive whole number.');
    process.exit(1);
  }
  const steamGameTitle = steamAppId
    ? await ask(rl, 'Steam store title (exact title used for deal lookups)', gameName)
    : undefined;

  console.log('\n' + '━'.repeat(60));
  console.log('Locales (comma-separated, first = default)');
  console.log('━'.repeat(60));
  const localesInput = await ask(rl, 'Locales', 'en');
  const locales = localesInput
    .split(',')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => slugify(l) || l);
  if (locales.length === 0 || !locales.includes('en')) {
    console.warn('⚠️ "en" must be present (default locale). Adding it.');
    locales.unshift('en');
  }
  // Dedupe.
  const uniqueLocales = Array.from(new Set(locales));

  console.log('\n' + '━'.repeat(60));
  console.log('Navigation categories (choose any; order is fixed)');
  console.log('━'.repeat(60));
  console.log('   Available categories (select only what the game actually supports):');
  for (const item of FIXED_NAVIGATION) {
    console.log(`   - ${item.key.padEnd(10)} ${item.description}`);
  }
  const catsInput = await ask(rl, 'Categories', '');
  const requestedKeys = catsInput
    .split(',')
    .map((c) => slugify(c.trim()))
    .filter(Boolean);
  const allowedKeys = new Set<string>(FIXED_NAVIGATION.map((item) => item.key));
  const unknownKeys = Array.from(new Set(requestedKeys.filter((key) => !allowedKeys.has(key))));
  if (unknownKeys.length > 0) {
    console.warn(`⚠️ Ignoring unsupported navigation categories: ${unknownKeys.join(', ')}`);
  }
  const selectedKeys = new Set(requestedKeys.filter((key) => allowedKeys.has(key)));
  const categories = FIXED_NAVIGATION
    .filter((item) => selectedKeys.has(item.key))
    .map(({ key, icon }) => ({ key, icon }));
  if (categories.length === 0) {
    console.warn('⚠️ No categories provided. navigation.ts will be empty — fill it manually.');
  }

  let clearContent = false;
  if (!KEEP_CONTENT) {
    console.log('\n' + '━'.repeat(60));
    console.log('⚠️  CONTENT LAYER');
    console.log('━'.repeat(60));
    console.log('   This will DELETE all demo MDX files under src/content/wiki/*/.');
    console.log('   Directory structure is preserved for you to drop in new content.');
    clearContent = await askBool(rl, 'Clear demo content?', false);
  }

  console.log('\n' + '━'.repeat(60));
  console.log('🏠  Homepage preset');
  console.log('━'.repeat(60));
  console.log('   1) codes     — hero "All Codes", badge-list codes module (codes-driven sites)');
  console.log('   2) guides    — hero wiki-style, steps module (guide-driven sites)');
  console.log('   3) keep      — keep the demo homepage JSON as a starting point');
  const presetAnswer = (await ask(rl, 'Preset [1/2/3]', '1')).trim();
  const homePreset: 'codes' | 'guides' | 'keep' =
    presetAnswer === '2' ? 'guides' : presetAnswer === '3' ? 'keep' : 'codes';

  let clearLanding = false;
  if (!KEEP_LANDING) {
    console.log('\n' + '━'.repeat(60));
    console.log('🌐  PROJECT LANDING PAGE');
    console.log('━'.repeat(60));
    console.log('   /landing is a marketing page for the GameWikiSoleTemplate project itself.');
    console.log('   Your game wiki does not need it. Removing it keeps your repo clean.');
    clearLanding = await askBool(rl, 'Remove the project landing page (/landing)?', true);
  }

  // --- Summarize planned changes -----------------------------------------
  const skinInput: SkinInput = {
    gameName,
    steamAppId,
    steamGameTitle,
    shortName,
    domain,
    tagline,
    description,
    legalNotice,
    themeHex,
    platform,
    developer,
    genre,
    navigationProfile,
    releaseDate,
    officialUrl,
    locales: uniqueLocales,
    categories,
    utilityNavigationItems: (() => {
      const items = readUtilityNavigationItems(read('src/config/navigation.ts'));
      if (items === null) throw new Error('Could not safely parse existing non-content navigation items; aborting to prevent utility-link loss.');
      return items;
    })(),
    clearContent,
    clearLanding,
    homePreset,
    layoutPreset: siteBrief?.layoutPreset ?? 'classic',
  };

  console.log('\n' + '━'.repeat(60));
  console.log(`📋 Planned changes${DRY_RUN ? ' (DRY RUN — nothing will be written)' : ''}`);
  console.log('━'.repeat(60));
  console.log(`   Game:        ${gameName}`);
  console.log(`   Steam App:   ${steamAppId ? steamAppId + ' — ' + (steamGameTitle ?? gameName) : '(not configured; live stats and deals disabled)'}`);
  console.log(`   Short name:  ${shortName}`);
  console.log(`   Domain:      ${domain}`);
  console.log(`   Theme:       ${themeHex} → HSL(${preview.h}, ${preview.s}%, ${preview.l}%)`);
  console.log(`   Locales:     ${uniqueLocales.join(', ')}`);
  console.log(`   Nav profile:  ${navigationProfile}`);
  console.log(`   Categories:  ${orderCategories(categories, navigationProfile).map((c) => c.key).join(', ') || '(none)'}`);
  console.log(`   Clear demo:  ${clearContent ? 'YES' : 'no'}`);
  console.log(`   Remove /landing: ${skinInput.clearLanding ? 'YES' : 'no'}`);
  console.log('   Files to write:');
  console.log('     - src/config/site.ts');
  console.log('     - src/config/navigation.ts');
  console.log('     - src/styles/globals.css (4 theme lines only)');
  console.log('     - src/i18n/routing.ts');
  console.log('     - src/i18n/ui.ts');
  console.log(`     - src/locales/{${uniqueLocales.join(',')}}.json`);
  console.log('     - public/manifest.json');
  console.log('     - .env.example (Cloudflare Pages build variables reset to your domain; demo Giscus cleared)');

  const proceed = DRY_RUN || await askBool(rl, '\nProceed with these changes?', false);
  rl.close();
  failOnLeftoverAnswers();
  if (!proceed) {
    console.log('\n🚫 Aborted. No files were changed.');
    process.exit(0);
  }

  // --- Apply -------------------------------------------------------------
  console.log('\n🔧 Applying changes…');

  write('src/config/site.ts', rewriteSiteTs(skinInput));
  console.log('   ✅ src/config/site.ts');

  write('src/config/navigation.ts', rewriteNavigationTs(skinInput));
  console.log('   ✅ src/config/navigation.ts');

  write('src/styles/globals.css', rewriteGlobalsCss(skinInput));
  console.log('   ✅ src/styles/globals.css');

  write('src/i18n/routing.ts', rewriteRoutingTs(skinInput));
  console.log('   ✅ src/i18n/routing.ts');

  write('src/i18n/ui.ts', rewriteUiTs(skinInput));
  console.log('   ✅ src/i18n/ui.ts');

  for (const locale of uniqueLocales) {
    const localePath = `src/locales/${locale}.json`;
    const existing = fs.existsSync(path.resolve(ROOT, localePath))
      ? read(localePath)
      : undefined;
    write(localePath, rewriteLocaleJson(skinInput, locale, existing));
    if (!DRY_RUN) {
      // Ensure content dir exists for this locale.
      fs.mkdirSync(path.resolve(ROOT, 'src/content/wiki', locale), { recursive: true });
    }
    console.log(`   ✅ ${localePath}`);
  }

  // Delete locale JSONs the forker did NOT choose — but ONLY demo-named files
  // (en/ja) that still CARRY demo content (site.name check, not just the
  // filename): pristine demo leftovers are an identity leak and keep
  // `pnpm check-config` red, but a file a previous run already rewrote for
  // the forker's own game (they chose ja then, not now) is translation work —
  // it takes the warn-and-keep path instead of a silent delete. Anything
  // else — a locale the user added via a previous run or `pnpm new-locale` —
  // is likewise reported, never deleted.
  if (!DRY_RUN && fs.existsSync(path.resolve(ROOT, 'src/locales'))) {
    const orphanLocales: string[] = [];
    for (const file of fs.readdirSync(path.resolve(ROOT, 'src/locales'))) {
      if (!file.endsWith('.json')) continue;
      const key = file.replace(/\.json$/, '');
      if (uniqueLocales.includes(key)) continue;
      if (
        DEMO_LOCALES.includes(key) &&
        isDemoLocaleContent(read(path.join('src/locales', file)))
      ) {
        fs.unlinkSync(path.resolve(ROOT, 'src/locales', file));
        console.log(`   🗑️  Removed src/locales/${file} (locale not chosen — still demo translation leftover)`);
      } else {
        orphanLocales.push(file);
      }
    }
    if (orphanLocales.length > 0) {
      console.warn(`\n   ⚠️  Kept ${orphanLocales.length} locale file(s) not in your chosen locales (${uniqueLocales.join(', ')}) — NOT deleted:`);
      for (const f of orphanLocales) console.warn(`      src/locales/${f}`);
      console.warn('      These were kept because they are either not demo files, or demo-named files you');
      console.warn('      already rewrote for your own game — either way they may hold translation work.');
      console.warn('      Delete them yourself if they are leftovers — until then `pnpm check-config` stays red.');
    }
  }

  const manifestOutput = rewriteManifest(skinInput);
  if (
    !skinInput.gameName.toLowerCase().includes('anvil quest') &&
    manifestOutput.toLowerCase().includes('anvil quest')
  ) {
    throw new Error('rewriteManifest produced leftover "Anvil Quest" branding in public/manifest.json');
  }
  write('public/manifest.json', manifestOutput);
  console.log('   ✅ public/manifest.json');

  write('.env.example', rewriteEnvExample(skinInput));
  console.log('   ✅ .env.example (Cloudflare Pages environment template)');

  // Reset the demo author registry so fork sites don't inherit demo authors.
  const authorsPath = 'src/config/authors.ts';
  if (fs.existsSync(path.resolve(ROOT, authorsPath))) {
    const src = read(authorsPath);
    const cleaned = src.replace(/\n\s*\/\/ DEMO .*?\n\s*'[^']+'.*?\{[^}]*\},\n/, '\n');
    // Only claim success when the demo block actually matched — an upstream
    // authors.ts format change must not print a false ✅.
    if (cleaned !== src) {
      write(authorsPath, cleaned);
      console.log('   ✅ src/config/authors.ts (demo author removed)');
    }
  }

  if (clearContent) {
    const n = clearDemoContent(categories);
    console.log(`   🗑️  Removed ${n} demo MDX file${n === 1 ? '' : 's'} under src/content/wiki/`);
    if (categories.length > 0) {
      const s = scaffoldContent(categories);
      console.log(`   📄 Created ${s} scaffold article${s === 1 ? '' : 's'} (one per category, en/)`);
    }
  }

  if (skinInput.clearLanding) {
    const n = removeLandingPage();
    if (n > 0) {
      console.log(`   🗑️  Removed ${n} project landing page file${n === 1 ? '' : 's'} (src/components/landing/, src/config/landing.ts, src/pages/landing* incl. the /landing/docs center, public/images/showcase/ + wechat-qr.jpg; docs/handbook markdown stays as repo docs)`);
    }
  }

  if (siteBrief) {
    const extras = applyBriefExtras(ROOT, siteBrief, { dryRun: DRY_RUN });
    if (extras.updatedLocale) console.log(`   ✅ ${extras.updatedLocale} (hero & showcase brief)`);
    if (extras.updatedPackageJson) console.log('   ✅ package.json (brief identity)');
  }

  if (!DRY_RUN) {
    const initHashesPath = path.resolve(ROOT, '.template-init-hashes.json');
    let prevFiles: Record<string, string> = {};
    let prevDeleted: string[] = [];
    if (fs.existsSync(initHashesPath)) {
      try {
        const prev = JSON.parse(fs.readFileSync(initHashesPath, 'utf8'));
        if (prev && typeof prev.files === 'object' && prev.files) prevFiles = prev.files;
        if (prev && Array.isArray(prev.deleted_prefixes)) prevDeleted = prev.deleted_prefixes;
      } catch { /* recreate cleanly */ }
    }
    const lfSha256 = (relPath: string): string | null => {
      const abs = path.resolve(ROOT, relPath);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
      const normalized = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
      return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
    };
    const mutatedCandidates = [
      'src/styles/globals.css',
      'src/i18n/routing.ts',
      'src/i18n/ui.ts',
      'package.json',
      '.env.example',
      'public/manifest.json',
      'src/config/project.ts',
      'src/config/authors.ts',
    ];
    const nextFiles: Record<string, string> = { ...prevFiles };
    for (const rel of mutatedCandidates) {
      const digest = lfSha256(rel);
      if (digest) nextFiles[rel] = digest;
    }
    const deletedSet = new Set(prevDeleted);
    if (skinInput.clearLanding) {
      for (const p of LANDING_PATHS) deletedSet.add(p);
    }
    fs.writeFileSync(
      initHashesPath,
      JSON.stringify(
        {
          schema_version: 1,
          updated_at: new Date().toISOString(),
          files: nextFiles,
          deleted_prefixes: [...deletedSet].sort(),
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
  }

  // --- Next steps --------------------------------------------------------
  console.log('\n' + '━'.repeat(60));
  console.log('✅ Base config complete.');
  console.log('━'.repeat(60));
  console.log('\n📌 Remaining tasks (see docs/apply-template.md):');
  console.log('   • Create a game-specific mark at src/assets/branding/brand-mark.png.');
  console.log('           Follow docs/brand-mark-workflow.md, then run pnpm gen-assets --force.');
  console.log('           Do not publish while the generated favicon set still uses the template mark.');
  console.log('           Replace only the homepage hero image when you have final artwork.');
  console.log('   • Fill homepage modules in src/locales/<locale>.json');
  console.log('           (home.hero / start / explore / faq / updates).');
  console.log('   • Add article MDX under src/content/wiki/<locale>/<category>/.');
  console.log('           Then fill nav.<key> + overview.<key> in locale JSONs.');
  console.log('   • Translate non-English locale JSONs + copy MDX bodies.');
  console.log('   • After deploy, run `pnpm check-sitemap` to verify all URLs.');
  console.log('\n   Then: pnpm dev    (preview)');
  console.log('         pnpm build  (verify production build)\n');

}

main().catch((err) => {
  console.error('\n❌', err instanceof Error ? err.message : err);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
});
