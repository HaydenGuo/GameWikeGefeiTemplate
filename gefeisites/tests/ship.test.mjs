import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpClient } from '../lib/mcp.mjs';
import { loadProject } from '../lib/project.mjs';
import { ASTRO_LEGACY_SITEMAP_REDIRECTS, shipProject } from '../lib/ship.mjs';

async function mockShipEngine() {
  const calls = [];
  let created = false;
  const theme = {};
  const pages = {};
  let clock = 100;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('Content-Type', 'application/json');
    if (request.url.startsWith('/upload')) {
      response.end(JSON.stringify({ url: `/_a/${new URL(request.url, 'http://local').searchParams.get('name')}` }));
      return;
    }
    const message = JSON.parse(body);
    if (message.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name, arguments: args } = message.params;
    calls.push({ name, args });
    const fail = (code) => reply({ content: [{ type: 'text', text: `${code}: fixture error` }], isError: true });
    const ok = (v) => reply({ content: [{ type: 'text', text: JSON.stringify(v) }] });
    switch (name) {
      case 'get_site':
        created ? ok({ site: { id: 's_ship', domain: 'ship.example', settings: { data: {} } } }) : fail('not_found');
        break;
      case 'create_site':
        created = true;
        ok({ site: { id: 's_ship', domain: args.domain } });
        break;
      case 'theme_read':
        theme[args.path] ? ok(theme[args.path]) : fail('not_found');
        break;
      case 'theme_put':
        theme[args.path] = { sha: `sha-${Object.keys(theme).length + 1}`, content: args.content };
        ok(theme[args.path]);
        break;
      case 'page_read':
        pages[args.path] ? ok({ page: pages[args.path] }) : fail('not_found');
        break;
      case 'page_upsert':
        pages[args.path] = { ...args, updated_at: clock++ };
        ok({ saved: true });
        break;
      case 'asset_upload_url':
        ok({ upload_url: `http://127.0.0.1:${server.address().port}/upload` });
        break;
      case 'check':
        ok({ done: true, checked: Object.keys(pages).length, total: Object.keys(pages).length, errors: 0, warnings: 0, findings: [] });
        break;
      default:
        ok({ ok: true, tool: name });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new McpClient(`http://127.0.0.1:${server.address().port}/mcp`, 'fixture');
  await client.initialize();
  return { client, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('shipProject creates missing site, runs deploy once, skips unchanged worker deploy, and supports pureEngine', async () => {
  const engine = await mockShipEngine();
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-ship-'));
  const stateDir = path.join(temp, 'state');
  const distDir = path.join(temp, 'dist');
  try {
    const base = await loadProject();
    const miniProject = {
      ...base,
      pages: [base.pages[0]],
      searchIndex: [{ url: '/', title: 'Home', description: 'Desc', kind: 'page', excerpt: 'Body' }],
    };

    const dryMissing = await shipProject(miniProject, engine.client, 'ship.example', {
      apply: false,
      create: true,
      stateDirectory: stateDir,
    });
    assert.equal(dryMissing.site.wouldCreate, true);
    assert.equal(engine.calls.filter((c) => c.name === 'create_site').length, 0);

    let deployCalls = 0;
    const deployAssetsFn = async () => {
      deployCalls++;
      return { deployed: true };
    };

    const first = await shipProject(miniProject, engine.client, 'ship.example', {
      apply: true,
      create: true,
      migrate: true,
      pvuv: true,
      bindDomain: true,
      publish: true,
      indexNow: true,
      deployAssetsFn,
      stateDirectory: stateDir,
    });
    assert.equal(first.site.id, 's_ship');
    assert.equal(deployCalls, 1);
    assert.equal(first.assetsDeployed.skipped, false);
    const redirectCall = engine.calls.find((c) => c.name === 'redirect_put');
    assert.deepEqual(redirectCall.args.redirects, ASTRO_LEGACY_SITEMAP_REDIRECTS);
    assert.ok(first.launch.published);
    assert.ok(first.launch.indexNow);

    const second = await shipProject(miniProject, engine.client, 'ship.example', {
      apply: true,
      fast: true,
      deployAssetsFn,
      stateDirectory: stateDir,
    });
    assert.equal(deployCalls, 1);
    assert.equal(second.assetsDeployed.skipped, true);
    assert.equal(second.assetsDeployed.reason, 'assets_unchanged');

    await mkdir(distDir, { recursive: true });
    const pure = await shipProject(miniProject, engine.client, 'ship.example', {
      apply: true,
      pureEngine: true,
      distDir,
      deployAssetsFn,
      stateDirectory: stateDir,
    });
    assert.equal(deployCalls, 1);
    assert.equal(pure.assetsDeployed.reason, 'pure_engine_mode');
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});
