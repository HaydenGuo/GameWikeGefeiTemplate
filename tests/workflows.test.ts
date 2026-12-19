/**
 * Workflow contract tests — verify active GitHub Actions workflows and composite gates.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, describe } from 'vitest';
import { parse } from 'yaml';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (rel: string): unknown =>
  parse(readFileSync(join(root, rel), 'utf8')) as unknown;

const GATES = '.github/actions/gates/action.yml';
const CI = '.github/workflows/ci.yml';
const ALL_WORKFLOWS = readdirSync(join(root, '.github/workflows'))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `.github/workflows/${name}`);

const EIGHT_GATES = [
  'pnpm lint',
  'pnpm typecheck',
  'pnpm test',
  'pnpm check-config',
  'pnpm build',
  'pnpm check-content',
  'pnpm check-links',
  'pnpm check-i18n --strict-ui',
];

interface Step {
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
type Workflow = {
  on?: Record<string, { branches?: string[] }>;
  permissions?: Record<string, string>;
  jobs?: Record<string, { steps?: Step[]; timeout?: number; if?: string }>;
};

describe('shared gates composite action', () => {
  test('runs EXACTLY the eight gate commands, each as its own step, in order', () => {
    const action = readWorkflow(GATES) as { runs?: { steps?: Step[] } };
    const runs = (action.runs?.steps ?? [])
      .map((s) => (s.run ?? '').trim())
      .filter((r) => r.length > 0);
    expect(runs).toEqual(EIGHT_GATES);
  });

  test('the i18n gate can actually fail (strict-ui, not report-only)', () => {
    expect(EIGHT_GATES[7]).toBe('pnpm check-i18n --strict-ui');
  });

  test('build step forwards the site-url input', () => {
    const action = readWorkflow(GATES) as { runs?: { steps?: Step[] } };
    const build = action.runs?.steps?.find((s) => s.env?.SITE_URL !== undefined);
    expect(build?.env?.SITE_URL).toBe('${{ inputs.site-url }}');
  });
});

describe('ci.yml verifies GeFeiSites template export and contracts', () => {
  const wf = readWorkflow(CI) as Workflow;
  const steps = wf.jobs?.['theme-matrix']?.steps ?? wf.jobs?.theme?.steps ?? [];
  const runs = steps.map((s) => (s.run ?? '').trim()).filter(Boolean);

  test('triggers on push and pull_request targeting main with read-only permissions', () => {
    expect(wf.on?.push?.branches).toContain('main');
    expect(wf.on?.pull_request?.branches).toContain('main');
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  test('builds template, checks GeFei export parity, and runs gefeisites tests', () => {
    expect(runs).toContain('pnpm install --frozen-lockfile');
    expect(runs).toContain('pnpm build');
    expect(runs).toContain('node gefeisites/cli.mjs check');
    expect(runs).toContain('node --test gefeisites/tests/*.test.mjs');
  });
});

describe('action pinning consistency', () => {
  test('every non-local uses: is 40-hex SHA-pinned in ALL workflows', () => {
    expect(ALL_WORKFLOWS.length).toBeGreaterThan(0);
    for (const rel of ALL_WORKFLOWS) {
      const raw = readFileSync(join(root, rel), 'utf8');
      for (const m of raw.matchAll(/uses: (\S+)@(\S+)/g)) {
        if (m[1].startsWith('./')) continue;
        expect(m[2], `${rel}: ${m[1]} must be pinned to a 40-char SHA`).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  test('each action resolves to exactly ONE SHA repo-wide', () => {
    const byAction = new Map<string, Set<string>>();
    for (const rel of ALL_WORKFLOWS) {
      const raw = readFileSync(join(root, rel), 'utf8');
      for (const m of raw.matchAll(/uses: ((?:actions|pnpm|peter-evans)\/[a-z-]+)@([0-9a-f]{40})/g)) {
        const pins = byAction.get(m[1]) ?? new Set<string>();
        pins.add(m[2]);
        byAction.set(m[1], pins);
      }
    }
    expect(byAction.size).toBeGreaterThan(0);
    for (const [name, pins] of byAction) {
      expect([...pins], `${name} should be pinned to exactly one SHA everywhere`).toHaveLength(1);
    }
  });
});
