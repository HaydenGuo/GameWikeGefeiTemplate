import test from 'node:test';
import assert from 'node:assert/strict';
import { assetRoutes, workerNameForDomain } from '../lib/routes.mjs';

test('asset routes cover static directories and root files without claiming whole hosts', () => {
  const routes = assetRoutes(['/_astro/main.js', '/pagefind/pagefind.js', '/images/hero.webp', '/favicon.svg'], 'wiki.example');
  assert.equal(routes.length, 8);
  assert.ok(routes.some((route) => route.pattern === 'wiki.example/_astro/*'));
  assert.ok(routes.some((route) => route.pattern === 'www.wiki.example/favicon.svg'));
  assert.ok(routes.every((route) => !/^[^/]+\/\*$/.test(route.pattern)));
  assert.throws(() => assetRoutes(['/images/*'], 'wiki.example'), /Invalid asset path/);
  assert.throws(() => assetRoutes(['/image.webp'], 'https://wiki.example'), /hostname/);
  assert.equal(assetRoutes(['/image.webp'], 'game.wiki.example', 'wiki.example')[0].zone_name, 'wiki.example');
  assert.throws(() => assetRoutes(['/image.webp'], 'wiki.example', 'other.example'), /zone/);
});

test('workerNameForDomain derives safe unique worker names and excludeEngineOwned filters favicons', () => {
  assert.equal(workerNameForDomain('www.PlanetZoo2-Game.wiki'), 'planetzoo2-game-wiki-assets');
  const longName = workerNameForDomain('very-long-subdomain-name-for-a-multi-word-game-wiki-template-test.example.com');
  assert.ok(longName.endsWith('-assets') && longName.length <= 63);
  const filtered = assetRoutes(
    ['/_astro/main.js', '/favicon.svg', '/apple-touch-icon.png', '/manifest.json', '/brand-mark-512.png'],
    'wiki.example',
    undefined,
    { excludeEngineOwned: true },
  );
  assert.equal(filtered.length, 4);
  assert.ok(!filtered.some((r) => r.pattern.includes('favicon') || r.pattern.includes('apple-touch-icon') || r.pattern.includes('manifest')));
  assert.ok(filtered.some((r) => r.pattern === 'wiki.example/brand-mark-512.png'));
});
