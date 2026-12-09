import { isIP } from 'node:net';

export function assetRoutes(assetPaths, domain, zone = domain?.replace(/^www\./i, '')) {
  const hostname = domain?.toLowerCase().replace(/^www\./, '');
  if (!hostname || isIP(hostname) || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(hostname)) {
    throw new Error('Use the site hostname, for example game.example.com');
  }
  const zoneName = zone?.toLowerCase();
  if (!zoneName || (hostname !== zoneName && !hostname.endsWith(`.${zoneName}`))) throw new Error('The Cloudflare zone must contain the site hostname');
  const patterns = new Set();
  for (const assetPath of assetPaths) {
    if (!assetPath.startsWith('/') || assetPath.includes('*') || assetPath.includes('?')) throw new Error(`Invalid asset path ${assetPath}`);
    const slash = assetPath.indexOf('/', 1);
    patterns.add(slash < 0 ? assetPath : `${assetPath.slice(0, slash)}/*`);
  }
  return [hostname, `www.${hostname}`].flatMap((host) => [...patterns].sort().map((pattern) => ({ pattern: `${host}${pattern}`, zone_name: zoneName })));
}
