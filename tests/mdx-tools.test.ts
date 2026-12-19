import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const retiredPattern = new RegExp(`\\b${'gal'}${'lery'}\\b`, 'i');
const gameNamePattern = /\b(Path of Exile|PoE2|Wraeclast|Duelist|Shadow)\b/i;

function readComponent(name: string): string {
  return readFileSync(join(repoRoot, 'src/components/mdx', name), 'utf8');
}

function makeFakeElement(dataset: Record<string, string> = {}) {
  const listeners = new Map<string, Array<(event?: unknown) => void>>();
  return {
    dataset,
    value: '',
    textContent: '',
    hidden: false,
    blur() {},
    addEventListener(type: string, handler: (event?: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    emit(type: string, event?: unknown) {
      for (const handler of listeners.get(type) ?? []) {
        handler(event);
      }
    },
    listenerCount(type: string) {
      return (listeners.get(type) ?? []).length;
    },
  };
}

describe('MDX ProgressTracker & ItemTooltipCard components', () => {
  it('ProgressTracker.astro stays game-agnostic, clean, static-first, and supports 4 states', () => {
    const source = readComponent('ProgressTracker.astro');

    expect(retiredPattern.test(source)).toBe(false);
    expect(gameNamePattern.test(source)).toBe(false);
    expect(source).toContain('<noscript>');
    expect(source).toContain('aria-live');
    expect(source).toContain('localStorage');
    expect(source).toContain('dataset.ptReady');
    expect(source).toContain('wiki:progress:v1:');

    for (const state of ['unknown', 'not_reached', 'claimed', 'missed']) {
      expect(source).toContain(state);
    }
  });

  it('ProgressTracker inline script handles profiles, non-double-counting metrics, reset, and storage failures', () => {
    const source = readComponent('ProgressTracker.astro');
    const scriptMatch = source.match(/<script is:inline>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const inlineScript = scriptMatch![1];

    const storageData = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => storageData.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storageData.set(key, val);
      },
    };

    const profileInput = makeFakeElement();
    profileInput.value = 'Default';
    const groupFilter = makeFakeElement();
    groupFilter.value = '__all__';
    const resetBtn = makeFakeElement();
    const warningEl = makeFakeElement();
    warningEl.hidden = true;
    const statusEl = makeFakeElement();
    const claimedOut = makeFakeElement();
    const missedOut = makeFakeElement();
    const unknownOut = makeFakeElement();

    const metricOut = makeFakeElement();
    const metricEl = {
      dataset: { ptMetric: 'points' },
      querySelector: (sel: string) => (sel === '[data-pt-metric-val]' ? metricOut : null),
    };

    const selA = makeFakeElement();
    const rowA = {
      dataset: { ptItemId: 'item-a', ptGroup: 'Act 1', ptWeights: JSON.stringify({ points: 2 }), ptState: 'unknown' },
      hidden: false,
      querySelector: (sel: string) => (sel === '[data-pt-state-select]' ? selA : null),
    };

    const selB = makeFakeElement();
    const rowB = {
      dataset: { ptItemId: 'item-b', ptGroup: 'Act 2', ptWeights: JSON.stringify({ points: 3 }), ptState: 'unknown' },
      hidden: false,
      querySelector: (sel: string) => (sel === '[data-pt-state-select]' ? selB : null),
    };

    const root = {
      dataset: { ptId: 'campaign', ptStorageKey: 'campaign-test' },
      querySelector(sel: string) {
        switch (sel) {
          case '[data-pt-profile]': return profileInput;
          case '[data-pt-group-filter]': return groupFilter;
          case '[data-pt-reset]': return resetBtn;
          case '[data-pt-warning]': return warningEl;
          case '[data-pt-status]': return statusEl;
          case '[data-pt-count-claimed]': return claimedOut;
          case '[data-pt-count-missed]': return missedOut;
          case '[data-pt-count-unknown]': return unknownOut;
          default: return null;
        }
      },
      querySelectorAll(sel: string) {
        if (sel === '[data-pt-metric]') return [metricEl];
        if (sel === '[data-pt-row]') return [rowA, rowB];
        return [];
      },
    };

    const runInit = () => runInNewContext(inlineScript, {
      document: { querySelectorAll: () => [root] },
      window: { localStorage },
      Number,
      Set,
      Object,
      Array,
      JSON,
    });

    runInit();
    // Double execution guard
    runInit();
    expect(selA.listenerCount('change')).toBe(1);
    expect(resetBtn.listenerCount('click')).toBe(1);
    expect(unknownOut.textContent).toBe('2');
    expect(metricOut.textContent).toBe('0');

    // Claim item-a (+2), mark item-b missed (+0)
    selA.value = 'claimed';
    selA.emit('change');
    selB.value = 'missed';
    selB.emit('change');
    expect(claimedOut.textContent).toBe('1');
    expect(missedOut.textContent).toBe('1');
    expect(unknownOut.textContent).toBe('0');
    expect(metricOut.textContent).toBe('2');

    // Changing item-a again keeps sum non-double-counted
    selA.value = 'claimed';
    selA.emit('change');
    expect(metricOut.textContent).toBe('2');

    // Switch profile -> clean slate for Alt
    profileInput.value = 'Alt';
    profileInput.emit('change');
    expect(claimedOut.textContent).toBe('0');
    expect(unknownOut.textContent).toBe('2');
    expect(metricOut.textContent).toBe('0');

    // Group filter hides non-matching row
    groupFilter.value = 'Act 1';
    groupFilter.emit('change');
    expect(rowA.hidden).toBe(false);
    expect(rowB.hidden).toBe(true);

    // Switch back to Default restores persisted state
    profileInput.value = 'Default';
    profileInput.emit('change');
    expect(claimedOut.textContent).toBe('1');
    expect(missedOut.textContent).toBe('1');
    expect(metricOut.textContent).toBe('2');

    // Reset profile clears only Default
    resetBtn.emit('click');
    expect(claimedOut.textContent).toBe('0');
    expect(missedOut.textContent).toBe('0');
    expect(unknownOut.textContent).toBe('2');
    expect(metricOut.textContent).toBe('0');

    // Check localStorage key format
    const raw = storageData.get('wiki:progress:v1:campaign-test');
    expect(raw).toBeDefined();
    expect(JSON.parse(raw!).profile).toBe('Default');

    // Storage write failure displays warning banner without crashing
    localStorage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    selA.value = 'claimed';
    selA.emit('change');
    expect(warningEl.hidden).toBe(false);
    expect(metricOut.textContent).toBe('2');
  });

  it('ProgressTracker inline script is prototype-safe for reserved profile names and round-trips cleanly', () => {
    const source = readComponent('ProgressTracker.astro');
    const scriptMatch = source.match(/<script is:inline>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const inlineScript = scriptMatch![1];

    const storageData = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => storageData.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storageData.set(key, val);
      },
    };

    const createHarness = () => {
      const profileInput = makeFakeElement();
      profileInput.value = 'Default';
      const groupFilter = makeFakeElement();
      groupFilter.value = '__all__';
      const resetBtn = makeFakeElement();
      const warningEl = makeFakeElement();
      warningEl.hidden = true;
      const statusEl = makeFakeElement();
      const claimedOut = makeFakeElement();
      const missedOut = makeFakeElement();
      const unknownOut = makeFakeElement();
      const selA = makeFakeElement();
      const rowA = {
        dataset: { ptItemId: 'item-a', ptGroup: 'Act 1', ptWeights: JSON.stringify({ points: 1 }), ptState: 'unknown' },
        hidden: false,
        querySelector: (sel: string) => (sel === '[data-pt-state-select]' ? selA : null),
      };
      const root = {
        dataset: { ptId: 'proto-test', ptStorageKey: 'proto-safe' },
        querySelector(sel: string) {
          switch (sel) {
            case '[data-pt-profile]': return profileInput;
            case '[data-pt-group-filter]': return groupFilter;
            case '[data-pt-reset]': return resetBtn;
            case '[data-pt-warning]': return warningEl;
            case '[data-pt-status]': return statusEl;
            case '[data-pt-count-claimed]': return claimedOut;
            case '[data-pt-count-missed]': return missedOut;
            case '[data-pt-count-unknown]': return unknownOut;
            default: return null;
          }
        },
        querySelectorAll(sel: string) {
          if (sel === '[data-pt-row]') return [rowA];
          return [];
        },
      };
      runInNewContext(inlineScript, {
        document: { querySelectorAll: () => [root] },
        window: { localStorage },
        Number,
        Set,
        Object,
        Array,
        JSON,
      });
      return { profileInput, resetBtn, warningEl, claimedOut, missedOut, unknownOut, selA };
    };

    const h1 = createHarness();
    const reservedProfiles = ['__proto__', 'constructor', 'toString', 'valueOf'];

    for (const name of reservedProfiles) {
      h1.profileInput.value = name;
      h1.profileInput.emit('change');
      expect(h1.claimedOut.textContent).toBe('0');
      expect(h1.unknownOut.textContent).toBe('1');
      h1.selA.value = name === 'constructor' ? 'missed' : 'claimed';
      h1.selA.emit('change');
      expect(h1.warningEl.hidden).toBe(true);
    }

    // Verify Object.prototype was not polluted.
    expect(({} as Record<string, unknown>)['item-a']).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(typeof ({}).toString).toBe('function');

    // Verify serialized JSON keeps reserved keys as own entries.
    const raw = storageData.get('wiki:progress:v1:proto-safe');
    expect(raw).toBeDefined();
    const parsed = JSON.parse(raw!);
    for (const name of reservedProfiles) {
      expect(Object.prototype.hasOwnProperty.call(parsed.profiles, name)).toBe(true);
    }

    // Reload from localStorage and verify clean round-trip for every reserved profile.
    const h2 = createHarness();
    for (const name of reservedProfiles) {
      h2.profileInput.value = name;
      h2.profileInput.emit('change');
      if (name === 'constructor') {
        expect(h2.missedOut.textContent).toBe('1');
        expect(h2.claimedOut.textContent).toBe('0');
      } else {
        expect(h2.claimedOut.textContent).toBe('1');
        expect(h2.missedOut.textContent).toBe('0');
      }
    }

    // Reset clears only the active reserved profile.
    h2.profileInput.value = '__proto__';
    h2.profileInput.emit('change');
    h2.resetBtn.emit('click');
    expect(h2.unknownOut.textContent).toBe('1');
    h2.profileInput.value = 'toString';
    h2.profileInput.emit('change');
    expect(h2.claimedOut.textContent).toBe('1');
  });

  it('ProgressTracker uses collision-proof indexed DOM IDs for distinct raw item IDs', () => {
    const source = readComponent('ProgressTracker.astro');

    expect(source).toContain('idHash');
    expect(source).toContain('baseSafeId');
    expect(source).toContain('safeInstanceId');
    expect(source).toContain('items.map((item, idx) =>');
    expect(source).toContain('${safeInstanceId}-row-${idx}');
    expect(source).toContain('for={rowSelectId}');
    expect(source).toContain('id={rowSelectId}');

    // Evaluate distinct instance IDs that sanitize to the same base string.
    const idHash = (raw: string) => {
      let h = 2166136261;
      for (let i = 0; i < raw.length; i += 1) {
        h ^= raw.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36);
    };
    const safeIdFor = (raw: string) => `${raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '-')}-${idHash(raw.trim())}`;
    expect(safeIdFor('act:1')).not.toBe(safeIdFor('act/1'));

    // Evaluate the exact template row ID strategy on colliding normalized raw IDs.
    const safeInstanceId = `pt-state-${safeIdFor('campaign')}`;
    const rawIds = ['a-b', 'a_b', 'a b', 'a/b'];
    const generated = rawIds.map((_raw, idx) => `${safeInstanceId}-row-${idx}`);
    expect(new Set(generated).size).toBe(rawIds.length);
  });

  it('ItemTooltipCard.astro is zero-JS, game-agnostic, and supports all 6 rarities', () => {
    const source = readComponent('ItemTooltipCard.astro');

    expect(retiredPattern.test(source)).toBe(false);
    expect(gameNamePattern.test(source)).toBe(false);
    expect(source).not.toMatch(/<script\b/i);

    const expectedRarities: Record<string, string> = {
      common: '#94a3b8',
      magic: '#34d399',
      rare: '#38bdf8',
      epic: '#a78bfa',
      unique: '#d97706',
      legendary: '#f59e0b',
    };

    for (const [rarity, hex] of Object.entries(expectedRarities)) {
      expect(source).toContain(rarity);
      expect(source).toContain(hex);
    }
  });
});

function writeConsumerContracts(siteRoot: string) {
  const files: Record<string, string> = {
    'src/components/layout/BaseLayout.astro': '---\nconst { pageKind } = Astro.props;\nconst moduleStylesCss = "";\n---\n',
    'src/components/layout/LocaleLayout.astro': "---\nconst { pageKind } = Astro.props;\nconst headers = ['pill-dock'];\nconst lists = ['atlas-index'];\n---\n",
    'src/components/home/HomePage.astro': '---\nconst hero = "codex-ledger";\nconst img = optimizeThumb(null);\n---\n<LocaleLayout pageKind="home" />\n',
    'src/components/article/ArticlePage.astro': '---\nconst layouts = ["hero-banner", "db-dossier"];\n---\n<LocaleLayout pageKind="article" />\n',
    'src/components/article/ListPage.astro': '---\n---\n<LocaleLayout pageKind="category" />\n',
  };
  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(siteRoot, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
}

describe('sync-template.mjs CLI', () => {
  it('exits 2 and reports requires_merge for legacy 6b99760-style target without copying', () => {
    const tmpSite = mkdtempSync(join(tmpdir(), 'gw-sync-legacy-'));
    try {
      const baseLayout = join(tmpSite, 'src/components/layout/BaseLayout.astro');
      mkdirSync(dirname(baseLayout), { recursive: true });
      writeFileSync(baseLayout, "---\nimport '../styles/modules.css';\n---\n", 'utf8');

      const scriptPath = join(repoRoot, 'scripts/sync-template.mjs');
      const result = spawnSync(
        process.execPath,
        [scriptPath, '--from', repoRoot, '--to', tmpSite, '--apply'],
        { encoding: 'utf8' },
      );

      expect(result.status).toBe(2);
      const report = JSON.parse(result.stdout);
      expect(report.requires_merge).toHaveLength(5);
      const mergeFiles = report.requires_merge.map((item: { file: string }) => item.file);
      expect(mergeFiles).toEqual([
        'src/components/layout/BaseLayout.astro',
        'src/components/layout/LocaleLayout.astro',
        'src/components/home/HomePage.astro',
        'src/components/article/ArticlePage.astro',
        'src/components/article/ListPage.astro',
      ]);
      expect(report.requires_merge[0].missing_markers).toEqual(['moduleStylesCss', 'pageKind']);
      expect(existsSync(join(tmpSite, 'src/components/mdx/ProgressTracker.astro'))).toBe(false);
    } finally {
      rmSync(tmpSite, { recursive: true, force: true });
    }
  });

  it('catches mixed a866895 HomePage missing pageKind="home" and missing ListPage contract', () => {
    const tmpSite = mkdtempSync(join(tmpdir(), 'gw-sync-mixed-'));
    try {
      writeConsumerContracts(tmpSite);
      // Simulate pre-39f4c4b HomePage (has optimizeThumb & codex-ledger, lacks pageKind="home")
      writeFileSync(
        join(tmpSite, 'src/components/home/HomePage.astro'),
        '---\nconst hero = "codex-ledger";\nconst img = optimizeThumb(null);\n---\n<LocaleLayout />\n',
        'utf8',
      );
      rmSync(join(tmpSite, 'src/components/article/ListPage.astro'));

      const scriptPath = join(repoRoot, 'scripts/sync-template.mjs');
      const result = spawnSync(
        process.execPath,
        [scriptPath, '--from', repoRoot, '--to', tmpSite],
        { encoding: 'utf8' },
      );

      expect(result.status).toBe(2);
      const report = JSON.parse(result.stdout);
      expect(report.requires_merge.map((r: { file: string }) => r.file)).toEqual([
        'src/components/home/HomePage.astro',
        'src/components/article/ListPage.astro',
      ]);
      expect(report.requires_merge[0].missing_markers).toEqual(['pageKind="home"']);
    } finally {
      rmSync(tmpSite, { recursive: true, force: true });
    }
  });

  it('supports dry-run and apply for an up-to-date target without touching denylisted site files', () => {
    const tmpSite = mkdtempSync(join(tmpdir(), 'gw-sync-test-'));
    try {
      writeConsumerContracts(tmpSite);

      const sentinelConfig = join(tmpSite, 'src/config/site.ts');
      const sentinelContent = join(tmpSite, 'src/content/wiki/en/guides/test.mdx');
      mkdirSync(dirname(sentinelConfig), { recursive: true });
      mkdirSync(dirname(sentinelContent), { recursive: true });

      const configBody = 'export const siteConfig = { name: "Fixture Site" };\n';
      const guideBody = '---\ntitle: Test Guide\n---\n\nSentinel content.\n';
      writeFileSync(sentinelConfig, configBody, 'utf8');
      writeFileSync(sentinelContent, guideBody, 'utf8');

      const scriptPath = join(repoRoot, 'scripts/sync-template.mjs');

      // 1. Dry-run
      const dryRunRaw = execFileSync(process.execPath, [scriptPath, '--from', repoRoot, '--to', tmpSite], {
        encoding: 'utf8',
      });
      const dryRun = JSON.parse(dryRunRaw);
      expect(dryRun.mode).toBe('dry-run');
      expect(dryRun.requires_merge).toEqual([]);
      expect(dryRun.planned_or_copied).toContain('src/components/mdx/ProgressTracker.astro');
      expect(dryRun.planned_or_copied).toContain('src/components/mdx/ItemTooltipCard.astro');
      expect(existsSync(join(tmpSite, 'src/components/mdx/ProgressTracker.astro'))).toBe(false);

      // 2. Apply
      const applyRaw = execFileSync(
        process.execPath,
        [scriptPath, '--from', repoRoot, '--to', tmpSite, '--apply'],
        { encoding: 'utf8' },
      );
      const applied = JSON.parse(applyRaw);
      expect(applied.mode).toBe('apply');
      expect(applied.requires_merge).toEqual([]);
      expect(applied.planned_or_copied).toContain('src/components/mdx/ProgressTracker.astro');
      expect(applied.planned_or_copied).toContain('src/components/mdx/ItemTooltipCard.astro');
      expect(applied.planned_or_copied).toContain('src/components/home/HeroBlocks.astro');
      expect(applied.planned_or_copied).toContain('src/components/home/blocks/HomeModulesPack.astro');
      expect(existsSync(join(tmpSite, 'src/components/mdx/ProgressTracker.astro'))).toBe(true);
      expect(existsSync(join(tmpSite, 'src/components/mdx/ItemTooltipCard.astro'))).toBe(true);

      // Sentinel files remain untouched
      expect(readFileSync(sentinelConfig, 'utf8')).toBe(configBody);
      expect(readFileSync(sentinelContent, 'utf8')).toBe(guideBody);

      // 3. Second apply skips unchanged files via SHA-256
      const repeatRaw = execFileSync(
        process.execPath,
        [scriptPath, '--from', repoRoot, '--to', tmpSite, '--apply'],
        { encoding: 'utf8' },
      );
      const repeated = JSON.parse(repeatRaw);
      expect(repeated.planned_or_copied).toEqual([]);
      expect(repeated.skipped_unchanged).toContain('src/components/mdx/ProgressTracker.astro');
      expect(repeated.skipped_unchanged).toContain('src/components/mdx/ItemTooltipCard.astro');
    } finally {
      rmSync(tmpSite, { recursive: true, force: true });
    }
  });

  it('exits 1 before writing anything when a required source file is missing', () => {
    const tmpSource = mkdtempSync(join(tmpdir(), 'gw-sync-src-'));
    const tmpSite = mkdtempSync(join(tmpdir(), 'gw-sync-dst-'));
    try {
      mkdirSync(join(tmpSource, 'src/themes'), { recursive: true });
      mkdirSync(join(tmpSource, 'src/styles/modules'), { recursive: true });
      writeFileSync(join(tmpSource, 'src/themes/demo.css'), '/* demo */\n', 'utf8');
      writeConsumerContracts(tmpSite);

      const scriptPath = join(repoRoot, 'scripts/sync-template.mjs');
      const result = spawnSync(
        process.execPath,
        [scriptPath, '--from', tmpSource, '--to', tmpSite, '--apply'],
        { encoding: 'utf8' },
      );

      expect(result.status).toBe(1);
      const report = JSON.parse(result.stdout);
      expect(report.missing_in_source).toContain('src/components/mdx/ProgressTracker.astro');
      expect(existsSync(join(tmpSite, 'src/themes/demo.css'))).toBe(false);
    } finally {
      rmSync(tmpSource, { recursive: true, force: true });
      rmSync(tmpSite, { recursive: true, force: true });
    }
  });
});
