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

test('migrateLegacySite syncs custom components, validates MDX imports, prunes unused demo assets, and links node_modules', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-migrate-ext-'));
  const legacyDir = path.join(temp, 'legacy');
  const targetDir = path.join(temp, 'target');
  const sharedModules = path.join(temp, 'shared_node_modules');
  try {
    await mkdir(sharedModules, { recursive: true });
    await writeFile(path.join(sharedModules, 'marker.txt'), 'ok');

    await mkdir(path.join(legacyDir, 'src/config'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/content/wiki/en/guides'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/components/mdx'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/assets/articles'), { recursive: true });
    await writeFile(path.join(legacyDir, 'src/config/site.ts'), 'export const site = { name: "Scam Wiki" };\n');
    await writeFile(path.join(legacyDir, 'src/components/mdx/LiveSteamActivity.astro'), '<div>Live Steam</div>\n');
    await writeFile(path.join(legacyDir, 'src/assets/articles/scam-cover.png'), 'real-png');
    await writeFile(
      path.join(legacyDir, 'src/content/wiki/en/guides/activity.mdx'),
      "import LiveSteamActivity from '~/components/mdx/LiveSteamActivity.astro';\n\n# Activity\n",
    );

    await mkdir(path.join(targetDir, 'src/config'), { recursive: true });
    await mkdir(path.join(targetDir, 'src/components'), { recursive: true });
    await mkdir(path.join(targetDir, 'src/assets/articles'), { recursive: true });
    await mkdir(path.join(targetDir, 'public/models'), { recursive: true });
    await mkdir(path.join(targetDir, 'public/images/showcase'), { recursive: true });
    await mkdir(path.join(targetDir, 'public/images/home'), { recursive: true });
    await writeFile(path.join(targetDir, 'src/assets/articles/demo-weapon.png'), 'demo-png');
    await writeFile(path.join(targetDir, 'public/models/template-axe.glb'), 'glb');
    await writeFile(path.join(targetDir, 'public/images/showcase/demo-home.webp'), 'demo');
    await writeFile(path.join(targetDir, 'public/images/home/template-sword.webp'), 'demo');
    await writeFile(path.join(targetDir, 'public/images/fallback.png'), 'keep');

    const res = await migrateLegacySite({
      fromDir: legacyDir,
      targetDir,
      linkModules: sharedModules,
    });
    assert.deepEqual(res.copiedComponents, ['src/components/mdx/LiveSteamActivity.astro']);
    assert.equal(res.validatedImportsCount, 1);
    assert.equal(res.linkedModules, true);
    assert.ok(res.prunedDemoFiles.includes('public/models'));
    assert.ok(res.prunedDemoFiles.includes('public/images/showcase'));
    assert.ok(res.prunedDemoFiles.includes('public/images/home/template-sword.webp'));
    assert.ok(existsSync(path.join(targetDir, 'src/components/mdx/LiveSteamActivity.astro')));
    assert.ok(!existsSync(path.join(targetDir, 'src/assets/articles/demo-weapon.png')));
    assert.ok(existsSync(path.join(targetDir, 'src/assets/articles/scam-cover.png')));
    assert.ok(!existsSync(path.join(targetDir, 'public/models')));
    assert.ok(!existsSync(path.join(targetDir, 'public/images/showcase')));
    assert.ok(!existsSync(path.join(targetDir, 'public/images/home/template-sword.webp')));
    assert.ok(existsSync(path.join(targetDir, 'public/images/fallback.png')));
    assert.equal(await readFile(path.join(targetDir, 'node_modules/marker.txt'), 'utf8'), 'ok');

    // Missing import inside MDX fails fast without waiting for astro build.
    await writeFile(
      path.join(legacyDir, 'src/content/wiki/en/guides/broken.mdx'),
      "import MissingWidget from '~/components/mdx/MissingWidget.astro';\n\n# Broken\n",
    );
    await assert.rejects(
      migrateLegacySite({ fromDir: legacyDir, targetDir }),
      /Missing component\/module imports/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('migrateLegacySite disables template hero scene when legacy defines videoId without explicit scene opt-in', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-migrate-scene-'));
  const legacyDir = path.join(temp, 'legacy');
  const targetDir = path.join(temp, 'target');
  try {
    await mkdir(path.join(legacyDir, 'src/config'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/content/wiki/en/guides'), { recursive: true });
    await mkdir(path.join(legacyDir, 'src/locales'), { recursive: true });
    await writeFile(path.join(legacyDir, 'src/config/site.ts'), 'export const site = { name: "Zoo Wiki" };\n');
    await writeFile(
      path.join(legacyDir, 'src/locales/en.json'),
      JSON.stringify({ home: { hero: { title: 'Zoo Wiki', videoId: 'fnw_niw9nzQ' } } }),
    );

    await mkdir(path.join(targetDir, 'src/config'), { recursive: true });
    await mkdir(path.join(targetDir, 'src/locales'), { recursive: true });
    await writeFile(
      path.join(targetDir, 'src/locales/en.json'),
      JSON.stringify({ home: { hero: { title: 'Template', scene: { enabled: true, image: '/bg.webp' } } } }),
    );

    await migrateLegacySite({ fromDir: legacyDir, targetDir });
    const merged = JSON.parse(await readFile(path.join(targetDir, 'src/locales/en.json'), 'utf8'));
    assert.equal(merged.home.hero.videoId, 'fnw_niw9nzQ');
    assert.equal(merged.home.hero.scene.enabled, false);

    // Explicit legacy scene.enabled === true is respected.
    await writeFile(
      path.join(legacyDir, 'src/locales/en.json'),
      JSON.stringify({
        home: { hero: { title: 'Zoo Wiki', videoId: 'fnw_niw9nzQ', scene: { enabled: true } } },
      }),
    );
    await migrateLegacySite({ fromDir: legacyDir, targetDir });
    const mergedExplicit = JSON.parse(await readFile(path.join(targetDir, 'src/locales/en.json'), 'utf8'));
    assert.equal(mergedExplicit.home.hero.scene.enabled, true);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
