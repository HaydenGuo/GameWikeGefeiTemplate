import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpClient } from '../lib/mcp.mjs';
import { importProject } from '../lib/import.mjs';
import { loadProject, sha256 } from '../lib/project.mjs';

async function mockEngine() {
  const calls = [];
  const theme = {};
  const pages = {};
  let clock = 100;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('Content-Type', 'application/json');
    if (request.url.startsWith('/upload')) {
      response.end(JSON.stringify({ url: `/_a/${new URL(request.url, 'http://local').searchParams.get('name')}` })); return;
    }
    const message = JSON.parse(body);
    if (message.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name, arguments: args } = message.params;
    calls.push({ name, args });
    const fail = (code) => reply({ content: [{ type: 'text', text: `${code}: fixture error` }], isError: true });
    const success = (value) => reply({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    switch (name) {
      case 'get_site': success({ site: { id: 's_fixture', domain: 'fixture.example', settings: { data: { existing: true }, head_html: '<meta name="existing">' } } }); break;
      case 'theme_read': theme[args.path] ? success(theme[args.path]) : fail('not_found'); break;
      case 'page_read': pages[args.path] ? success({ page: pages[args.path] }) : fail('not_found'); break;
      case 'asset_upload_url': success({ upload_url: `http://127.0.0.1:${server.address().port}/upload` }); break;
      case 'theme_put': {
        const expected = theme[args.path]?.sha || 'new';
        if (args.base_sha !== expected) { fail('stale'); break; }
        theme[args.path] = { sha: sha256(args.content), content: args.content };
        success(theme[args.path]); break;
      }
      case 'page_upsert':
        if (args.base_updated_at !== (pages[args.path]?.updated_at || 0)) { fail('stale'); break; }
        pages[args.path] = { ...args, updated_at: clock++ };
        success({ saved: true }); break;
      default: success({ saved: true });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new McpClient(`http://127.0.0.1:${server.address().port}/mcp`, 'fixture');
  await client.initialize();
  return { client, calls, theme, pages, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('MCP text errors preserve engine not_found and stale error codes', async () => {
  const engine = await mockEngine();
  try { await assert.rejects(engine.client.call('theme_read', { site: 's_fixture', path: 'missing.html' }), (error) => error.code === 'not_found'); }
  finally { await engine.close(); }
});

test('import plan reads target versions and performs zero writes', async () => {
  const engine = await mockEngine();
  try {
    const result = await importProject(await loadProject(), engine.client, 'fixture.example');
    assert.equal(result.write, false);
    assert.equal(result.target.id, 's_fixture');
    assert.ok(engine.calls.every((call) => ['get_site', 'theme_read', 'page_read'].includes(call.name)));
  } finally { await engine.close(); }
});

test('full import uploads and rewrites assets, writes drafts, resumes and detects manual changes', async () => {
  const engine = await mockEngine();
  const directory = await mkdtemp(path.join(tmpdir(), 'gefei-import-'));
  try {
    const project = await loadProject();
    const result = await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    assert.equal(result.draftWritten, true);
    assert.equal(Object.keys(engine.theme).length, Object.keys(project.theme).length);
    assert.equal(Object.keys(engine.pages).length, project.pages.length);
    assert.ok(Object.values(engine.pages).every((page) => page.status === 'draft'));
    assert.equal(engine.calls[0].args.site, 'fixture.example');
    assert.ok(engine.calls.slice(1).every((call) => call.args.site === 's_fixture'));
    assert.equal(engine.pages['/'].content.html, project.pages.find((page) => page.path === '/').content.html.replaceAll('/brand-mark-512.png', '/_a/brand-mark-512.png'));
    assert.equal(engine.calls.find((call) => call.name === 'update_site').args.settings.data.existing, true);
    assert.equal(engine.calls.filter((call) => call.name === 'publish').length, 0);
    const uploadCalls = engine.calls.filter((call) => call.name === 'asset_upload_url').length;
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    assert.equal(engine.calls.filter((call) => call.name === 'asset_upload_url').length, uploadCalls);
    engine.theme['layout.html'].sha = 'manual-change';
    const callsBefore = engine.calls.length;
    await assert.rejects(importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory }), /Remote theme changed/);
    assert.ok(engine.calls.slice(callsBefore).every((call) => ['get_site', 'theme_read'].includes(call.name)));
  } finally { await engine.close(); await rm(directory, { recursive: true, force: true }); }
});

test('MCP stream transport selects the matching response and preserves session headers', async () => {
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push(options);
    const message = JSON.parse(options.body);
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { value: 42 } })}\n\n`, { headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'session-fixture' } });
  };
  const client = new McpClient('https://fixture.example/mcp', 'fixture', fetcher);
  assert.deepEqual(await client.request('fixture', {}), { value: 42 });
  await client.request('fixture', {});
  assert.equal(requests[1].headers['Mcp-Session-Id'], 'session-fixture');
});
