import assetPaths from './export/asset-paths.json' with { type: 'json' };

const staticPaths = new Set(assetPaths);

export async function routeRequest(request, env) {
  const pathname = decodeURIComponent(new URL(request.url).pathname);
  if (staticPaths.has(pathname)) return env.ASSETS.fetch(request);
  return env.GEFEISITES.fetch(request);
}

export default { fetch: routeRequest };
