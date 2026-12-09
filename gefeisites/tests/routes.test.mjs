import test from 'node:test';
import assert from 'node:assert/strict';
import { assetRoutes } from '../lib/routes.mjs';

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
