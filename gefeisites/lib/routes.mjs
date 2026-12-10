import { isIP } from 'node:net';

export const ENGINE_OWNED_ROOT_FILES = new Set([
  '/favicon.ico',
  '/favicon.svg',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/favicon-48x48.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/manifest.json',
]);

function normalizeHostname(domain) {
  const hostname = domain?.toLowerCase().replace(/^www\./, '');
  if (!hostname || isIP(hostname) || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(hostname)) {
    throw new Error('Use the site hostname, for example game.example.com');
  }
  return hostname;
}

export function workerNameForDomain(domain) {
  const hostname = normalizeHostname(domain);
  const slug = hostname.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const maxSlugLen = 63 - '-assets'.length;
  return `${slug.slice(0, maxSlugLen).replace(/-+$/g, '')}-assets`;
}

export function assetRoutes(assetPaths, domain, zone = domain?.replace(/^www\./i, ''), { excludeEngineOwned = false } = {}) {
  const hostname = normalizeHostname(domain);
  const zoneName = zone?.toLowerCase();
  if (!zoneName || (hostname !== zoneName && !hostname.endsWith(`.${zoneName}`))) throw new Error('The Cloudflare zone must contain the site hostname');
  const patterns = new Set();
  for (const assetPath of assetPaths) {
    if (!assetPath.startsWith('/') || assetPath.includes('*') || assetPath.includes('?')) throw new Error(`Invalid asset path ${assetPath}`);
    if (excludeEngineOwned && ENGINE_OWNED_ROOT_FILES.has(assetPath)) continue;
    const slash = assetPath.indexOf('/', 1);
    patterns.add(slash < 0 ? assetPath : `${assetPath.slice(0, slash)}/*`);
  }
  return [hostname, `www.${hostname}`].flatMap((host) => [...patterns].sort().map((pattern) => ({ pattern: `${host}${pattern}`, zone_name: zoneName })));
}
