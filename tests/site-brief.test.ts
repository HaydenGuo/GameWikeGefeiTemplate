import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyBriefExtras, briefToAnswers } from '../scripts/lib/site-brief';

describe('site-brief declarative initializer', () => {
  it('builds exact prompt answers with and without Steam App ID', () => {
    const withSteam = briefToAnswers({
      gameName: 'Test Zoo',
      domain: 'https://testzoo.example/',
      steamAppId: 123456,
      locales: ['en', 'ja'],
      categories: ['guides', 'codes'],
      preset: 'guides',
    });
    expect(withSteam).toHaveLength(20);
    expect(withSteam[0]).toBe('Test Zoo');
    expect(withSteam[2]).toBe('testzoo.example');
    expect(withSteam[12]).toBe('123456');
    expect(withSteam[13]).toBe('Test Zoo');
    expect(withSteam[17]).toBe('2');
    expect(withSteam[19]).toBe('y');

    const withoutSteamDry = briefToAnswers({
      gameName: 'Plain Wiki',
      domain: 'plainwiki.example',
    }, { dryRun: true });
    expect(withoutSteamDry).toHaveLength(18);
  });

  it('applies hero brief and package identity updates', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'site-brief-'));
    try {
      mkdirSync(path.join(dir, 'src/locales'), { recursive: true });
      writeFileSync(path.join(dir, 'src/locales/en.json'), JSON.stringify({
        home: { hero: { description: 'Old' }, interactiveShowcase: { enabled: true } },
      }));
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'old',
        homepage: 'https://old.example',
        repository: { type: 'git', url: 'https://github.com/a/old.git' },
      }));

      const res = applyBriefExtras(dir, {
        gameName: 'New Game',
        domain: 'newgame.example',
        heroDescription: 'Custom hero summary',
        heroCtaPrimary: 'All Guides',
        disableInteractiveShowcase: true,
        packageName: 'new-game-wiki',
        repoUrl: 'https://github.com/HaydenGuo/new-game-wiki.git',
      });

      expect(res.updatedLocale).toBe('src/locales/en.json');
      expect(res.updatedPackageJson).toBe(true);
      const locale = JSON.parse(readFileSync(path.join(dir, 'src/locales/en.json'), 'utf8'));
      expect(locale.home.hero.description).toBe('Custom hero summary');
      expect(locale.home.hero.ctaPrimary).toBe('All Guides');
      expect(locale.home.interactiveShowcase.enabled).toBe(false);
      const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      expect(pkg.name).toBe('new-game-wiki');
      expect(pkg.homepage).toBe('https://newgame.example');
      expect(pkg.repository.url).toBe('https://github.com/HaydenGuo/new-game-wiki.git');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
