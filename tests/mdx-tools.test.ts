import { execFileSync } from 'node:child_process';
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

describe('sync-template.mjs CLI', () => {
  it('supports dry-run and apply without touching denylisted site files', () => {
    const tmpSite = mkdtempSync(join(tmpdir(), 'gw-sync-test-'));
    try {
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
});
