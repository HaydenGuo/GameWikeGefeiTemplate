import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpClient } from '../lib/mcp.mjs';
import { extractSitemapUrls, fetchLegacySitemapUrls, runPreflight } from '../lib/preflight.mjs';

test('extractSitemapUrls parses both sitemap index and urlset XML', () => {
  const indexXml = '<sitemapindex><sitemap><loc>https://wiki.example/sitemap-0.xml</loc></sitemap></sitemapindex>';
  const urlXml = '<urlset><url><loc>https://wiki.example/?p=1&amp;lang=en</loc></url></urlset>';
  assert.deepEqual(extractSitemapUrls(indexXml), { sitemaps: ['https://wiki.example/sitemap-0.xml'], urls: [] });
  assert.deepEqual(extractSitemapUrls(urlXml), { sitemaps: [], urls: ['https://wiki.example/?p=1&lang=en'] });
});

test('runPreflight collects DoH blockers, Spaceship status, migration_assess, and writes sitemap URLs', async () => {
  const mcpServer = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    response.setHeader('Content-Type', 'application/json');
    if (message.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name } = message.params;
    const ok = (v) => reply({ content: [{ type: 'text', text: JSON.stringify(v) }] });
    if (name === 'domain_where') ok({ site: { id: 's_1', domain: { note: 'Whole-host worker route active' } } });
    else if (name === 'spaceship_domains') ok({ domains: [{ domain: 'wiki.example', on_cloudflare: false }] });
    else if (name === 'migration_assess') ok({ verdict: 'ok', ask: ['Confirm contact email'] });
    else ok({});
  });
  await new Promise((resolve) => mcpServer.listen(0, '127.0.0.1', resolve));

  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-preflight-'));
  const outFile = path.join(temp, 'old-urls.txt');
  try {
    const client = new McpClient(`http://127.0.0.1:${mcpServer.address().port}/mcp`, 'fixture');
    await client.initialize();

    const mockFetcher = async (url) => {
      const s = String(url);
      if (s.includes('type=DS')) return new Response(JSON.stringify({ Status: 0, Answer: [{ data: '12345 13 2 ABC' }] }));
      if (s.includes('type=NS')) return new Response(JSON.stringify({ Status: 0, Answer: [{ data: 'ns1.dns-parking.com.' }] }));
      if (s.includes('type=A') || s.includes('type=CNAME')) return new Response(JSON.stringify({ Status: 0, Answer: [] }));
      if (s.endsWith('/sitemap-index.xml')) {
        return new Response('<sitemapindex><sitemap><loc>https://wiki.example/sitemap-0.xml</loc></sitemap></sitemapindex>');
      }
      if (s.endsWith('/sitemap-0.xml')) {
        return new Response('<urlset><url><loc>https://wiki.example/</loc></url><url><loc>https://wiki.example/guides/</loc></url></urlset>');
      }
      return new Response('', { status: 404 });
    };

    const directUrls = await fetchLegacySitemapUrls('wiki.example', mockFetcher);
    assert.deepEqual(directUrls, ['https://wiki.example/', 'https://wiki.example/guides/']);

    const report = await runPreflight(client, 'https://www.wiki.example/', {
      migrate: true,
      outUrlsFile: outFile,
      fetcher: mockFetcher,
    });
    assert.equal(report.domain, 'wiki.example');
    assert.equal(report.cloudflarePreOnboardingRequired, true);
    assert.equal(report.spaceshipConfigured, true);
    assert.deepEqual(report.blockers.map((b) => b.code), [
      'dnssec_ds_present',
      'domain_not_on_cloudflare',
      'whole_host_worker_route_conflict',
    ]);
    assert.equal(report.legacyUrlsCount, 2);
    assert.ok(report.ownerActions.includes('Confirm contact email'));
    assert.ok(report.ownerActions.some((a) => a.includes('/cutover')));
    const written = await readFile(outFile, 'utf8');
    assert.ok(written.includes('https://wiki.example/guides/'));
  } finally {
    await new Promise((resolve) => mcpServer.close(resolve));
    await rm(temp, { recursive: true, force: true });
  }
});

test('runPreflight paginates spaceship_domains and handles configured=false cleanly', async () => {
  let spaceshipConfigured = true;
  const page1 = Array.from({ length: 100 }, (_, i) => ({ domain: `other-${i}.example`, on_cloudflare: true }));
  const mcpServer = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    response.setHeader('Content-Type', 'application/json');
    if (message.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name, arguments: args } = message.params;
    const ok = (v) => reply({ content: [{ type: 'text', text: JSON.stringify(v) }] });
    if (name === 'spaceship_domains') {
      if (!spaceshipConfigured) ok({ configured: false, tell_owner: 'not configured' });
      else if (!args.skip) ok({ domains: page1 });
      else ok({ domains: [{ domain: 'paged.example', on_cloudflare: false }] });
    } else if (name === 'domain_where') {
      ok({ zone: { id: 'z_1' } });
    } else {
      ok({});
    }
  });
  await new Promise((resolve) => mcpServer.listen(0, '127.0.0.1', resolve));
  try {
    const client = new McpClient(`http://127.0.0.1:${mcpServer.address().port}/mcp`, 'fixture');
    await client.initialize();
    const okFetcher = async () => new Response(JSON.stringify({ Status: 0, Answer: [] }));

    const paged = await runPreflight(client, 'paged.example', { migrate: false, fetcher: okFetcher });
    assert.equal(paged.spaceshipConfigured, true);
    assert.equal(paged.spaceshipDomain.domain, 'paged.example');
    assert.equal(paged.cloudflarePreOnboardingRequired, false);

    spaceshipConfigured = false;
    const unconfigured = await runPreflight(client, 'paged.example', { migrate: false, fetcher: okFetcher });
    assert.equal(unconfigured.spaceshipConfigured, false);
    assert.equal(unconfigured.spaceshipDomain, null);
  } finally {
    await new Promise((resolve) => mcpServer.close(resolve));
  }
});
