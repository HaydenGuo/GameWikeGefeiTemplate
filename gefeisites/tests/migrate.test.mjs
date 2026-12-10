import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deepMerge, migrateLegacySite } from '../lib/migrate.mjs';

test('deepMerge preserves new template keys while overriding legacy strings', () => {
  const base = {
    home: {
      hero: { title: 'Template Title', scene: { enabled: true, emblem: '/brand.png' } },
      interactiveShowcase: { enabled: true, title: 'Demo 3D' },
    },
    nav: { guides: 'Guides' },
  };
  const incoming = {
    home: {
      hero: { title: 'Legacy Zoo Wiki' },
    },
  };
  const merged = deepMerge(base, incoming);
  assert.equal(merged.home.hero.title, 'Legacy Zoo Wiki');
  assert.equal(merged.home.hero.scene.emblem, '/brand.png');
  assert.equal(merged.home.interactiveShowcase.enabled, true);
  assert.equal(merged.nav.guides, 'Guides');
});

test('migrateLegacySite supports dry-run and deterministic full copy + locale merge', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-migrate-'));
  const legacyDir = path.join(temp, 'legacy');
  const targetDir = path.join(temp, 'target');
  try {
    await mkdir(path.join(legacyDir, 'src/config'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/content/wiki/en/guides'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/locales'), { recursive: true });
    await mkdir(path.join(legacyDir, 'public/images'), { recursive: true });
    await writeFile(path.join(legacyDir, 'src/config/site.ts'), 'export const SITE = { name: "Legacy Wiki" };\n');
    await writeFile(path.join(legacyDir, 'src/config/navigation.ts'), 'export const NAVIGATION_CONFIG = [];\n');
    await writeFile(path.join(legacyDir, 'src/content/wiki/en/guides/zoo.mdx'), '# Zoo Guide\n');
    await writeFile(path.join(legacyDir, 'src/locales/en.json'), JSON.stringify({ home: { hero: { title: 'Zoo Hero' } } }));
    await writeFile(path.join(legacyDir, 'public/images/zoo.png'), 'png');

    await mkdir(path.join(targetDir, 'src/config'), { recursive: true });
    await mkdir(path.join(targetDir, 'src/content/wiki/en/guides'), { recursive: true });
    await mkdir(path.join(targetDir, 'src/locales'), { recursive: true });
    await mkdir(path.join(targetDir, 'public/images'), { recursive: true });
    await writeFile(path.join(targetDir, 'src/config/site.ts'), 'export const SITE = { name: "Demo" };\n');
    await writeFile(path.join(targetDir, 'src/content/wiki/en/guides/demo-only.mdx'), '# Demo\n');
    await writeFile(path.join(targetDir, 'src/locales/en.json'), JSON.stringify({
      home: { hero: { title: 'Demo' }, interactiveShowcase: { enabled: true }, decisionGuide: { title: 'Keep Me' } },
    }));
    await writeFile(path.join(targetDir, 'public/images/fallback.png'), 'fallback');
    await writeFile(path.join(targetDir, 'package.json'), JSON.stringify({ name: 'demo', homepage: 'https://demo.example', repository: { type: 'git', url: 'https://github.com/a/b.git' } }));

    const dry = await migrateLegacySite({ fromDir: legacyDir, targetDir, domain: 'zoo.example', name: 'zoo-wiki', dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.ok(existsSync(path.join(targetDir, 'src/content/wiki/en/guides/demo-only.mdx')));

    const applied = await migrateLegacySite({
      fromDir: legacyDir,
      targetDir,
      domain: 'zoo.example',
      name: 'zoo-wiki',
      repoUrl: 'https://github.com/HaydenGuo/zoo-wiki.git',
    });
    assert.equal(applied.replacedContent, true);
    assert.equal(applied.updatedPackageJson, true);
    assert.ok(!existsSync(path.join(targetDir, 'src/content/wiki/en/guides/demo-only.mdx')));
    assert.ok(existsSync(path.join(targetDir, 'src/content/wiki/en/guides/zoo.mdx')));
    assert.ok(existsSync(path.join(targetDir, 'public/images/zoo.png')));
    assert.ok(existsSync(path.join(targetDir, 'public/images/fallback.png')));

    const locale = JSON.parse(await readFile(path.join(targetDir, 'src/locales/en.json'), 'utf8'));
    assert.equal(locale.home.hero.title, 'Zoo Hero');
    assert.equal(locale.home.decisionGuide.title, 'Keep Me');
    assert.equal(locale.home.interactiveShowcase.enabled, false);

    const pkg = JSON.parse(await readFile(path.join(targetDir, 'package.json'), 'utf8'));
    assert.equal(pkg.name, 'zoo-wiki');
    assert.equal(pkg.homepage, 'https://zoo.example');
    assert.equal(pkg.repository.url, 'https://github.com/HaydenGuo/zoo-wiki.git');

    await assert.rejects(migrateLegacySite({ fromDir: path.join(temp, 'missing'), targetDir }), /not found/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
