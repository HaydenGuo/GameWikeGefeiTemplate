import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { McpClient } from '../lib/mcp.mjs';
import { DEFAULT_WIKI_FUNNEL, runEngineCheck, syncRedirects, runLaunchPipeline } from '../lib/launch.mjs';

async function mockLaunchEngine({ checkErrors = 0, extraWarnings = [], migrating = false, aiCrawlersNoZone = false } = {}) {
  const calls = [];
  let checkCount = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    response.setHeader('Content-Type', 'application/json');
    if (message.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name, arguments: args } = message.params;
    calls.push({ name, args });
    const success = (value) => reply({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    switch (name) {
      case 'get_site':
        success({
          site: {
            id: 's_launch',
            domain: 'wiki.example',
            domain_ready: !migrating,
            ...(migrating ? { settings: { migration: { state: 'building' } } } : {}),
          },
        });
        break;
      case 'ai_crawlers':
        if (aiCrawlersNoZone) {
          reply({ content: [{ type: 'text', text: 'no_zone: domain not yet in Cloudflare' }], isError: true });
        } else {
          success({ ok: true, tool: name });
        }
        break;
      case 'check':
        checkCount++;
        if (checkCount === 1) {
          success({ done: false, checked: 10, total: 20, errors: 0, warnings: 0, findings: [] });
        } else {
          const findings = [
            { level: 'warn', code: 'design_unstyled', path: 'style.css' },
            { level: 'warn', code: 'title_long', path: '/guides/long/' },
            ...extraWarnings,
            ...(checkErrors > 0 ? [{ level: 'error', code: 'broken_link', path: '/' }] : []),
          ];
          success({ done: true, checked: 20, total: 20, errors: checkErrors, warnings: 2, findings });
        }
        break;
      case 'redirect_check':
        success({ problems: [{ url: '/old-guide/', status: 'missing' }] });
        break;
      case 'redirect_put':
        success({ saved: args.redirects.length });
        break;
      default:
        success({ ok: true, tool: name });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new McpClient(`http://127.0.0.1:${server.address().port}/mcp`, 'fixture');
  await client.initialize();
  return { client, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('runEngineCheck paginates until done and separates accepted vs actionable warnings', async () => {
  const engine = await mockLaunchEngine();
  try {
    const result = await runEngineCheck(engine.client, 's_launch');
    assert.equal(result.done, true);
    assert.equal(result.attempts, 2);
    assert.equal(result.ok, true);
    assert.equal(result.acceptedWarnings.length, 1);
    assert.equal(result.actionableWarnings.length, 1);
    assert.equal(result.actionableWarnings[0].code, 'title_long');
  } finally {
    await engine.close();
  }
});

test('syncRedirects checks problem URLs and writes redirects only when write=true', async () => {
  const engine = await mockLaunchEngine();
  try {
    const dry = await syncRedirects(engine.client, 's_launch', {
      urls: ['/old-guide/'],
      redirects: [{ from: '/old-guide/', to: '/guides/new/' }],
      write: false,
    });
    assert.equal(dry.problems.length, 1);
    assert.equal(engine.calls.filter((c) => c.name === 'redirect_put').length, 0);

    const applied = await syncRedirects(engine.client, 's_launch', {
      urls: ['/old-guide/'],
      redirects: [{ from: '/old-guide/', to: '/guides/new/' }],
      write: true,
    });
    assert.equal(applied.appliedRedirects[0].saved, 1);
  } finally {
    await engine.close();
  }
});

test('runLaunchPipeline performs zero writes unless apply=true and blocks publish on errors', async () => {
  const cleanEngine = await mockLaunchEngine({ checkErrors: 0 });
  try {
    const dry = await runLaunchPipeline(cleanEngine.client, 'wiki.example', {
      apply: false,
      bindDomain: true,
      pvuv: true,
      emailTo: 'owner@example.com',
      publish: true,
    });
    assert.equal(dry.apply, false);
    assert.equal(dry.published, null);
    assert.ok(cleanEngine.calls.every((c) => ['get_site', 'ai_crawlers', 'check', 'launch_checklist'].includes(c.name)));

    const live = await runLaunchPipeline(cleanEngine.client, 'wiki.example', {
      apply: true,
      pointDns: true,
      bindDomain: true,
      pvuv: true,
      emailTo: 'owner@example.com',
      inbox: true,
      mediaSync: true,
      publish: true,
      publishNote: 'Launch v1',
      indexNow: true,
    });
    assert.ok(live.steps.domain_point_to_cloudflare);
    assert.ok(live.steps.domain_bind);
    assert.ok(live.steps.pvuv_connect);
    assert.ok(live.steps.pvuv_funnel);
    const funnelCall = cleanEngine.calls.find((c) => c.name === 'pvuv_funnel_save');
    assert.equal(funnelCall.args.name, DEFAULT_WIKI_FUNNEL.name);
    assert.deepEqual(funnelCall.args.steps, DEFAULT_WIKI_FUNNEL.steps);
    assert.ok(live.steps.email_routing);
    assert.ok(live.steps.inbox_setup);
    assert.ok(live.steps.media_sync);
    assert.ok(live.published);
    assert.ok(live.indexNow);

    const beforeSkip = cleanEngine.calls.filter((c) => c.name === 'pvuv_funnel_save').length;
    const skippedFunnel = await runLaunchPipeline(cleanEngine.client, 'wiki.example', {
      apply: true,
      pvuv: true,
      skipDefaultFunnel: true,
    });
    assert.equal(skippedFunnel.steps.pvuv_funnel, undefined);
    assert.equal(cleanEngine.calls.filter((c) => c.name === 'pvuv_funnel_save').length, beforeSkip);
  } finally {
    await cleanEngine.close();
  }

  const brokenEngine = await mockLaunchEngine({ checkErrors: 1 });
  try {
    await assert.rejects(
      runLaunchPipeline(brokenEngine.client, 'wiki.example', { apply: true, publish: true }),
      /Refusing to publish/,
    );
    assert.equal(brokenEngine.calls.filter((c) => c.name === 'publish').length, 0);
  } finally {
    await brokenEngine.close();
  }

  const migratingEngine = await mockLaunchEngine({ migrating: true, aiCrawlersNoZone: true });
  try {
    const res = await runLaunchPipeline(migratingEngine.client, 'wiki.example', {
      apply: true,
      publish: true,
      indexNow: true,
    });
    assert.equal(res.aiCrawlers.skipped, true);
    assert.equal(res.aiCrawlers.reason, 'no_zone');
    assert.ok(res.published);
    assert.equal(res.indexNow.skipped, true);
    assert.equal(res.indexNow.reason, 'migration_building');
    const pubCall = migratingEngine.calls.find((c) => c.name === 'publish');
    assert.equal(pubCall.args.skip_indexnow, true);
    assert.equal(migratingEngine.calls.filter((c) => c.name === 'indexnow_submit').length, 0);
  } finally {
    await migratingEngine.close();
  }

  const criticalWarnEngine = await mockLaunchEngine({
    extraWarnings: [{ level: 'warn', code: 'dataset_gf_camel', path: 'script.js' }],
  });
  try {
    await assert.rejects(
      runLaunchPipeline(criticalWarnEngine.client, 'wiki.example', { apply: true, publish: true }),
      /critical warning\(s\): dataset_gf_camel/,
    );
    assert.equal(criticalWarnEngine.calls.filter((c) => c.name === 'publish').length, 0);

    const acceptedRes = await runLaunchPipeline(criticalWarnEngine.client, 'wiki.example', {
      apply: true,
      publish: true,
      acceptedWarnings: ['design_unstyled', 'dataset_gf_camel'],
    });
    assert.ok(acceptedRes.published);
  } finally {
    await criticalWarnEngine.close();
  }
});
