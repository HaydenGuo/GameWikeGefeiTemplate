import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { McpClient } from '../lib/mcp.mjs';
import {
  defaultGoalForPath,
  buildArmPatch,
  createExperiment,
  putExperimentArm,
  listExperiments,
  getExperimentReport,
  endExperiment,
} from '../lib/experiment.mjs';

async function mockExperimentEngine() {
  const calls = [];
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
    reply({ content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: name, args }) }] });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new McpClient(`http://127.0.0.1:${server.address().port}/mcp`, 'fixture');
  await client.initialize();
  return { client, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('defaultGoalForPath picks homepage_nav_click for roots and wiki_deep_read for inner pages', () => {
  assert.equal(defaultGoalForPath('/'), 'homepage_nav_click');
  assert.equal(defaultGoalForPath('/ja/'), 'homepage_nav_click');
  assert.equal(defaultGoalForPath('/zh-Hant'), 'homepage_nav_click');
  assert.equal(defaultGoalForPath('/guides/beginner-guide/'), 'wiki_deep_read');
});

test('buildArmPatch builds lightweight declarative overrides, escapes </, and rejects empty patches', () => {
  assert.throws(() => buildArmPatch({}), /must specify at least one change/);
  const patch = buildArmPatch({
    title: 'Variant Title',
    css: '.hero-cta { background: #10b981; }',
    text: { 'h1': 'Faster Guide </script>' },
    hide: ['.promo-banner'],
    addClass: { '.hero-cta': 'ring-2' },
  });
  assert.equal(patch.title, 'Variant Title');
  assert.equal(patch.content.ab_css, '.hero-cta { background: #10b981; }');
  assert.ok(!patch.content.ab_patch.includes('</script>'));
  assert.ok(patch.content.ab_patch.includes('<\\/script>'));
  const parsed = JSON.parse(patch.content.ab_patch.replaceAll('<\\/', '</'));
  assert.deepEqual(parsed.hide, ['.promo-banner']);
  assert.deepEqual(parsed.addClass, { '.hero-cta': 'ring-2' });
});

test('experiment lifecycle helpers invoke GeFeiSites MCP tools with wiki default goals', async () => {
  const engine = await mockExperimentEngine();
  try {
    await createExperiment(engine.client, 's_test', {
      key: 'hero_cta_test',
      path: '/',
      hypothesis: 'Clearer CTA improves navigation clicks',
      minExposures: 150,
    });
    const createCall = engine.calls.find((c) => c.name === 'experiment_create');
    assert.equal(createCall.args.goal, 'homepage_nav_click');
    assert.equal(createCall.args.min_exposures, 150);

    const patch = buildArmPatch({ text: { '[data-home-slot="hero_primary"]': 'Start Playing' } });
    await putExperimentArm(engine.client, 's_test', {
      key: 'hero_cta_test',
      arm: 'variant_b',
      patch,
      note: 'Action CTA wording',
    });
    assert.equal(engine.calls.find((c) => c.name === 'experiment_arm_put').args.arm, 'variant_b');

    await listExperiments(engine.client, 's_test');
    assert.equal(engine.calls.filter((c) => c.name === 'experiment_list').length, 1);

    await getExperimentReport(engine.client, 's_test', { experiment: 'hero_cta_test', period: '7d' });
    const reportCall = engine.calls.find((c) => c.name === 'pvuv_report');
    assert.equal(reportCall.args.report, 'experiment');
    assert.equal(reportCall.args.params.experiment, 'hero_cta_test');

    await endExperiment(engine.client, 's_test', {
      key: 'hero_cta_test',
      result: 'variant_b won (+14% CTR)',
    });
    assert.equal(engine.calls.find((c) => c.name === 'experiment_end').args.result, 'variant_b won (+14% CTR)');
  } finally {
    await engine.close();
  }
});
