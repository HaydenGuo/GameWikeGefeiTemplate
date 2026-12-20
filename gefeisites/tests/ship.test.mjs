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

test('shipProject preserves existing draft status on incremental ship unless explicit status is passed', async () => {
  const engine = await mockShipEngine();
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-ship-status-'));
  const stateDir = path.join(temp, 'state');
  try {
    const base = await loadProject();
    const p1 = structuredClone(base.pages[0]);
    const p2 = structuredClone(base.pages[1]);
    const mini = { ...base, pages: [p1], searchIndex: [] };

    await shipProject(mini, engine.client, 'ship.example', {
      apply: true,
      create: true,
      stateDirectory: stateDir,
    });
    const firstUpsert = engine.calls.find((c) => c.name === 'page_upsert' && c.args.path === p1.path);
    assert.equal(firstUpsert.args.status, 'ready');

    // Simulate owner turning p1 back to draft remotely, then adding new p2 locally.
    await engine.client.call('page_upsert', { ...firstUpsert.args, status: 'draft', base_updated_at: 100 });
    const withNewPage = {
      ...base,
      pages: [p1, p2],
      searchIndex: [],
    };
    await shipProject(withNewPage, engine.client, 'ship.example', {
      apply: true,
      stateDirectory: stateDir,
    });

    // Now edit p1 locally -> incremental ship must update p1 content while preserving its draft status.
    const edited = {
      ...base,
      pages: [
        { ...p1, description: p1.description + ' Edited locally', source: { ...p1.source, document_sha256: 'changed-1' } },
        p2,
      ],
      searchIndex: [],
    };
    await shipProject(edited, engine.client, 'ship.example', {
      apply: true,
      stateDirectory: stateDir,
    });
    const upserts = engine.calls.filter((c) => c.name === 'page_upsert');
    const latestP1 = [...upserts].reverse().find((c) => c.args.path === p1.path);
    const latestP2 = [...upserts].reverse().find((c) => c.args.path === p2.path);
    assert.equal(latestP1.args.status, 'draft');
    assert.ok(latestP1.args.description.endsWith('Edited locally'));
    assert.equal(latestP2.args.status, 'ready');
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});

test('shipProject with pureEngine and publish defers search index upload until after publish succeeds', async () => {
  const engine = await mockShipEngine();
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-ship-postpub-search-'));
  const stateDir = path.join(temp, 'state');
  const distDir = path.join(temp, 'dist');
  try {
    await mkdir(distDir, { recursive: true });
    const base = await loadProject();
    const mini = {
      ...base,
      pages: [base.pages[0]],
      searchIndex: [{ url: '/', title: 'Home', description: 'Desc', kind: 'page', excerpt: 'Body' }],
    };

    const res = await shipProject(mini, engine.client, 'ship.example', {
      apply: true,
      create: true,
      pureEngine: true,
      publish: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(res.imported.pureEngineSummary.searchIndexUploaded, true);
    const publishIdx = engine.calls.findIndex((c) => c.name === 'publish');
    const searchPutIdx = engine.calls.findIndex((c) => c.name === 'data_put' && c.args.collection === 'search');
    assert.ok(publishIdx >= 0, 'publish must be called');
    assert.ok(searchPutIdx > publishIdx, `Expected search data_put (${searchPutIdx}) after publish (${publishIdx})`);
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});
