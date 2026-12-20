import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadProject, auditProject, renderPage, projectRoot } from './lib/project.mjs';
import { McpClient, resolveMcpCredentials } from './lib/mcp.mjs';
import { importProject } from './lib/import.mjs';
import { assetRoutes, workerNameForDomain } from './lib/routes.mjs';
import { migrateLegacySite } from './lib/migrate.mjs';
import { runEngineCheck, syncRedirects, runLaunchPipeline } from './lib/launch.mjs';
import { runPreflight } from './lib/preflight.mjs';
import { shipProject } from './lib/ship.mjs';
import {
  buildArmPatch,
  createExperiment,
  putExperimentArm,
  listExperiments,
  getExperimentReport,
  endExperiment,
} from './lib/experiment.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string', default: '4336' },
    site: { type: 'string' },
    zone: { type: 'string' },
    status: { type: 'string' },
    write: { type: 'boolean', default: false },
    original: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '6' },
    only: { type: 'string' },
    endpoint: { type: 'string' },
    from: { type: 'string' },
    domain: { type: 'string' },
    name: { type: 'string' },
    repo: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'keep-showcase': { type: 'boolean', default: false },
    'keep-demo': { type: 'boolean', default: false },
    'link-modules': { type: 'string' },
    'accept-warning': { type: 'string' },
    'urls-file': { type: 'string' },
    'redirects-file': { type: 'string' },
    apply: { type: 'boolean', default: false },
    'point-dns': { type: 'boolean', default: false },
    'bind-domain': { type: 'boolean', default: false },
    pvuv: { type: 'boolean', default: false },
    'email-to': { type: 'string' },
    'email-local': { type: 'string', default: 'contact' },
    inbox: { type: 'boolean', default: false },
    'media-sync': { type: 'boolean', default: false },
    publish: { type: 'boolean', default: false },
    note: { type: 'string' },
    indexnow: { type: 'boolean', default: false },
    'skip-default-funnel': { type: 'boolean', default: false },
    key: { type: 'string' },
    path: { type: 'string' },
    goal: { type: 'string' },
    hypothesis: { type: 'string' },
    'min-exposures': { type: 'string' },
    metric: { type: 'string' },
    arm: { type: 'string' },
    title: { type: 'string' },
    description: { type: 'string' },
    template: { type: 'string' },
    css: { type: 'string' },
    'patch-file': { type: 'string' },
    period: { type: 'string' },
    result: { type: 'string' },
    fast: { type: 'boolean', default: false },
    'pure-engine': { type: 'boolean', default: false },
    'allow-chunking': { type: 'boolean', default: false },
    'skip-guide': { type: 'boolean', default: false },
    'worker-name': { type: 'string' },
    'engine-service': { type: 'string', default: 'gefeisites' },
    'include-favicons': { type: 'boolean', default: false },
    create: { type: 'boolean', default: false },
    migrate: { type: 'boolean', default: false },
    'new-site-confirmed': { type: 'boolean', default: false },
    'out-urls': { type: 'string' },
    'sitemap-redirects': { type: 'boolean', default: false },
    'skip-assets-deploy': { type: 'boolean', default: false },
  },
});

async function writeWranglerAssetsConfig(project, siteHost, { zone, workerName, engineService = 'gefeisites', includeFavicons = false } = {}) {
  const assetPaths = JSON.parse(await readFile(path.join(project.source, 'asset-paths.json'), 'utf8'));
  const config = JSON.parse(await readFile(path.join(projectRoot, 'gefeisites/wrangler.jsonc'), 'utf8'));
  const resolvedName = workerName || workerNameForDomain(siteHost);
  const routes = assetRoutes(assetPaths, siteHost, zone, { excludeEngineOwned: !includeFavicons });
  await mkdir(path.join(projectRoot, '.gefei'), { recursive: true });
  const output = path.join(projectRoot, '.gefei/wrangler-assets.json');
  await writeFile(
    output,
    JSON.stringify(
      {
        ...config,
        name: resolvedName,
        main: '../gefeisites/worker.mjs',
        assets: { ...config.assets, directory: '../dist' },
        services: [{ binding: 'GEFEISITES', service: engineService }],
        routes,
      },
      null,
      2,
    ) + '\n',
  );
  return { output, workerName: resolvedName, engineService, routes };
}

function deployWranglerAssets(configPath) {
  const win = process.platform === 'win32';
  const wranglerBin = win && existsSync('D:/Tools/nodejs/wrangler.cmd') ? 'D:/Tools/nodejs/wrangler.cmd' : 'npx';
  const args = wranglerBin.endsWith('wrangler.cmd')
    ? ['deploy', '--config', configPath]
    : ['wrangler', 'deploy', '--config', configPath];
  const stdout = win
    ? execFileSync('cmd.exe', ['/d', '/s', '/c', wranglerBin, ...args], { cwd: projectRoot, encoding: 'utf8', timeout: 180_000 })
    : execFileSync(wranglerBin, args, { cwd: projectRoot, encoding: 'utf8', timeout: 180_000 });
  return { configPath, stdout: stdout.trim() };
}

function parseCsv(value) {
  return value ? value.split(',').map((item) => item.trim()).filter(Boolean) : undefined;
}

async function createConnectedClient(endpointOption) {
  const { endpoint, token } = resolveMcpCredentials({ endpoint: endpointOption });
  const client = new McpClient(endpoint, token);
  await client.initialize();
  return client;
}

async function readUrlsFile(filePath) {
  if (!filePath) return [];
  const raw = await readFile(path.resolve(filePath), 'utf8');
  if (filePath.endsWith('.json')) {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('URLs JSON file must contain an array of strings');
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  }
  return raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

async function readRedirectsFile(filePath) {
  if (!filePath) return [];
  const parsed = JSON.parse(await readFile(path.resolve(filePath), 'utf8'));
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed).map(([from, to]) => ({ from, to: String(to) }));
  }
  throw new Error('Redirects JSON file must contain an array of {from, to} or an object map');
}

async function main() {
  const command = positionals[0];

  if (command === 'preflight') {
    const targetDomain = values.domain || values.site;
    if (!targetDomain) throw new Error('Use --domain <hostname>');
    const client = await createConnectedClient(values.endpoint);
    const result = await runPreflight(client, targetDomain, {
      migrate: values.migrate,
      outUrlsFile: values['out-urls'],
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'migrate') {
    const result = await migrateLegacySite({
      fromDir: values.from,
      domain: values.domain,
      name: values.name,
      repoUrl: values.repo,
      dryRun: values['dry-run'],
      keepInteractiveShowcase: values['keep-showcase'],
      pruneDemo: !values['keep-demo'],
      linkModules: values['link-modules'],
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'engine-check') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    const client = await createConnectedClient(values.endpoint);
    const acceptedWarnings = parseCsv(values['accept-warning']);
    const result = await runEngineCheck(client, values.site, acceptedWarnings ? { acceptedWarnings } : {});
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (command === 'redirects') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    const urls = await readUrlsFile(values['urls-file']);
    const redirects = await readRedirectsFile(values['redirects-file']);
    const client = await createConnectedClient(values.endpoint);
    const result = await syncRedirects(client, values.site, { urls, redirects, write: values.write });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'launch') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    const client = await createConnectedClient(values.endpoint);
    const acceptedWarnings = parseCsv(values['accept-warning']);
    const result = await runLaunchPipeline(client, values.site, {
      apply: values.apply,
      pointDns: values['point-dns'],
      bindDomain: values['bind-domain'],
      pvuv: values.pvuv,
      skipDefaultFunnel: values['skip-default-funnel'],
      emailTo: values['email-to'],
      emailLocal: values['email-local'],
      inbox: values.inbox,
      mediaSync: values['media-sync'],
      publish: values.publish,
      publishNote: values.note,
      indexNow: values.indexnow,
      ...(acceptedWarnings ? { acceptedWarnings } : {}),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'ab') {
    const action = positionals[1];
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    const client = await createConnectedClient(values.endpoint);
    if (action === 'create') {
      const minExposures = values['min-exposures'] !== undefined ? Number.parseInt(values['min-exposures'], 10) : undefined;
      if (minExposures !== undefined && !Number.isFinite(minExposures)) throw new Error('Use an integer for --min-exposures');
      console.log(JSON.stringify(await createExperiment(client, values.site, {
        key: values.key,
        path: values.path,
        goal: values.goal,
        hypothesis: values.hypothesis,
        minExposures,
        metric: values.metric,
      }), null, 2));
      return;
    }
    if (action === 'arm') {
      const fileInput = values['patch-file'] ? JSON.parse(await readFile(path.resolve(values['patch-file']), 'utf8')) : {};
      const patch = buildArmPatch({
        ...fileInput,
        ...(values.title !== undefined ? { title: values.title } : {}),
        ...(values.description !== undefined ? { description: values.description } : {}),
        ...(values.template !== undefined ? { template: values.template } : {}),
        ...(values.css !== undefined ? { css: values.css } : {}),
      });
      console.log(JSON.stringify(await putExperimentArm(client, values.site, {
        key: values.key,
        arm: values.arm,
        patch,
        note: values.note,
      }), null, 2));
      return;
    }
    if (action === 'list') {
      console.log(JSON.stringify(await listExperiments(client, values.site), null, 2));
      return;
    }
    if (action === 'report') {
      console.log(JSON.stringify(await getExperimentReport(client, values.site, {
        experiment: values.key,
        period: values.period,
        goal: values.goal,
        metric: values.metric,
      }), null, 2));
      return;
    }
    if (action === 'end') {
      console.log(JSON.stringify(await endExperiment(client, values.site, {
        key: values.key,
        result: values.result,
      }), null, 2));
      return;
    }
    throw new Error('Use ab create|arm|list|report|end');
  }

  const project = await loadProject();
  if (command === 'routes') {
    const written = await writeWranglerAssetsConfig(project, values.site, {
      zone: values.zone,
      workerName: values['worker-name'],
      engineService: values['engine-service'],
      includeFavicons: values['include-favicons'],
    });
    console.log(JSON.stringify(written, null, 2));
    return;
  }
  if (command === 'check') { console.log(JSON.stringify(await auditProject(project), null, 2)); return; }
  if (command === 'import') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    const client = await createConnectedClient(values.endpoint);
    if (!values['skip-guide'] && !values.fast) {
      await client.call('get_guide', { part: 'toc' });
    }
    let targetSite = values.site;
    if (values.create) {
      let existing = null;
      try {
        existing = await client.call('get_site', { site: values.site });
      } catch {
        existing = null;
      }
      const existingId = existing?.site?.id || existing?.id;
      if (existingId) {
        targetSite = existingId;
      } else {
        const created = await client.call('create_site', {
          domain: values.site,
          name: values.name || project.site?.name || values.site,
          lang: project.site?.lang || 'en',
        });
        targetSite = created?.site?.id || created?.id || values.site;
      }
    }
    const concurrency = Number.parseInt(values.concurrency, 10);
    if (!Number.isFinite(concurrency) || concurrency < 1) throw new Error('Use a positive integer for --concurrency');
    const paths = parseCsv(values.only);
    console.log(JSON.stringify(await importProject(project, client, targetSite, {
      write: values.write,
      status: values.status,
      concurrency,
      paths,
      fast: values.fast,
      pureEngine: values['pure-engine'],
      allowChunking: values['allow-chunking'],
    }), null, 2));
    return;
  }
  if (command === 'ship') {
    if (!values.site) throw new Error('Use --site <domain-or-id>');
    const client = await createConnectedClient(values.endpoint);
    const concurrency = Number.parseInt(values.concurrency, 10);
    if (!Number.isFinite(concurrency) || concurrency < 1) throw new Error('Use a positive integer for --concurrency');
    const legacyUrls = await readUrlsFile(values['urls-file']);
    const redirects = await readRedirectsFile(values['redirects-file']);
    const acceptedWarnings = parseCsv(values['accept-warning']);
    const deployAssetsFn = values['skip-assets-deploy'] || values['pure-engine']
      ? undefined
      : async ({ domain }) => {
        const host = values.domain || domain || values.site;
        const written = await writeWranglerAssetsConfig(project, host, {
          zone: values.zone,
          workerName: values['worker-name'],
          engineService: values['engine-service'],
          includeFavicons: values['include-favicons'],
        });
        return deployWranglerAssets(written.output);
      };
    const result = await shipProject(project, client, values.site, {
      apply: Boolean(values.apply || values.write),
      status: values.status,
      create: values.create,
      migrate: values.migrate,
      newSiteConfirmed: values['new-site-confirmed'],
      concurrency,
      fast: values.fast,
      pureEngine: values['pure-engine'],
      allowChunking: values['allow-chunking'],
      legacyUrls,
      redirects,
      includeLegacySitemapRedirects: values['sitemap-redirects'] || values.migrate,
      deployAssetsFn,
      pointDns: values['point-dns'],
      bindDomain: values['bind-domain'],
      pvuv: values.pvuv,
      skipDefaultFunnel: values['skip-default-funnel'],
      emailTo: values['email-to'],
      emailLocal: values['email-local'],
      inbox: values.inbox,
      mediaSync: values['media-sync'],
      publish: values.publish,
      publishNote: values.note,
      indexNow: values.indexnow,
      ...(acceptedWarnings ? { acceptedWarnings } : {}),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command !== 'preview') throw new Error('Use check, routes, preview, import, migrate, preflight, engine-check, redirects, launch, ship, or ab');
  const dist = path.join(projectRoot, 'dist');
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.pf_fragment': 'application/octet-stream', '.pf_index': 'application/octet-stream', '.pf_meta': 'application/octet-stream' };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const page = project.pages.find((entry) => entry.path === pathname);
      if (page && !values.original) { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(renderPage(project, page)); return; }
      let file = path.resolve(dist, `.${pathname}`);
      if (!file.startsWith(dist + path.sep) && file !== dist) { response.writeHead(403); response.end(); return; }
      try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html'); } catch { /* Serve the source 404 below. */ }
      try {
        const content = await readFile(file);
        response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
        response.end(content);
      } catch {
        response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(values.original ? await readFile(path.join(dist, '404.html')) : renderPage(project, project.notFound));
      }
    } catch { response.writeHead(500); response.end('Preview failed'); }
  });
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  server.listen(Number(values.port), '127.0.0.1', () => console.log(`${values.original ? 'Original' : 'Engine'} preview http://127.0.0.1:${values.port}`));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
