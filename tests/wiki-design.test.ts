import { describe, expect, it } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyBriefExtras, briefToAnswers } from '../scripts/lib/site-brief';
import { parseDesign } from '../src/lib/wiki-design';

const brief = { gameName: 'Guide', domain: 'guide.example' };
describe('design profile: orthogonal to the content preset', () => {
  it('rejects typos before the CLI writes anything', () => {
    expect(() => briefToAnswers({ ...brief, designProfile: 'fields' as never })).toThrow('designProfile');
    expect(() => parseDesign(null)).toThrow('designProfile');
  });
  it('does not add prompts, overwrite omitted values, or mutate during dry run', () => {
    const root = mkdtempSync(join(tmpdir(), 'wiki-design-'));
    try {
      const config = join(root, 'src/config/wiki-design.json');
      for (const designProfile of ['field','tactical','classic'] as const) {
        const choice = { ...brief, designProfile };
        const before = existsSync(config) ? readFileSync(config, 'utf8') : null;
        expect(briefToAnswers(choice)).toEqual(briefToAnswers(brief));
        applyBriefExtras(root, choice, { dryRun: true });
        expect(existsSync(config) ? readFileSync(config, 'utf8') : null).toBe(before);
        applyBriefExtras(root, choice);
        applyBriefExtras(root, brief);
        expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ profile: designProfile });
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('checks built HTML and export before a single incremental ship', () => {
    const scripts = JSON.parse(readFileSync('package.json','utf8')).scripts;
    expect(scripts['gefei:ship-fast']).toMatch(/^pnpm check:fast && pnpm gefei:check && node .* ship --write .*--fast --pure-engine$/);
  });
});