import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpClient } from '../lib/mcp.mjs';
import {
  computePageSyncHash,
  findChunkBoundaries,
  fitSearchIndexPayload,
  importProject,
  offloadOversizedHtml,
  syncSearchIndex,
} from '../lib/import.mjs';
import { loadProject, sha256 } from '../lib/project.mjs';

async function mockEngine({ hashedUploads = false } = {}) {
  const calls = [];
  const theme = {};
  const pages = {};
  const site = { id: 's_fixture', domain: 'fixture.example', settings: { data: { existing: true }, head_html: '<meta name="existing">' } };
  let clock = 100;
  let uploadSeq = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('Content-Type', 'application/json');
    if (request.url.startsWith('/upload')) {
      const name = new URL(request.url, 'http://local').searchParams.get('name');
      const url = hashedUploads ? `/_a/u${++uploadSeq}-${name}` : `/_a/${name}`;
      response.end(JSON.stringify({ url })); return;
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
      case 'get_site': success({ site }); break;
      case 'update_site': Object.assign(site, args, { settings: { ...site.settings, ...args.settings } }); success({ saved: true }); break;
      case 'theme_read': theme[args.path] ? success(theme[args.path]) : fail('not_found'); break;
      case 'page_read': {
        const key = pages[args.path] ? args.path : `${args.path}/`;
        pages[key] ? success({ page: pages[key] }) : fail('not_found');
        break;
      }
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
  return { client, calls, theme, pages, site, close: () => new Promise((resolve) => server.close(resolve)) };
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
    const writesBefore = engine.calls.filter((call) => ['page_upsert', 'theme_put', 'update_site', 'brand_set'].includes(call.name)).length;
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    assert.equal(engine.calls.filter((call) => call.name === 'asset_upload_url').length, uploadCalls);
    assert.equal(engine.calls.filter((call) => ['page_upsert', 'theme_put', 'update_site', 'brand_set'].includes(call.name)).length, writesBefore);
    engine.pages['/'].status = 'ready';
    engine.pages['/'].content.published = '2026-01-01';
    engine.pages['/'].updated_at += 1000;
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    const changed = structuredClone(project);
    changed.pages.find((page) => page.path === '/').description += ' Updated.';
    const pageWritesBefore = engine.calls.filter((call) => call.name === 'page_upsert').length;
    await importProject(changed, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    assert.equal(engine.calls.filter((call) => call.name === 'page_upsert').length, pageWritesBefore + 1);
    assert.equal(engine.pages['/'].status, 'ready');
    assert.equal(engine.pages['/'].content.published, '2026-01-01');
    engine.theme['layout.html'].sha = 'manual-change';
    engine.theme['layout.html'].content += '<!-- owner change -->';
    const callsBefore = engine.calls.length;
    await assert.rejects(importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory }), /Remote theme changed/);
    assert.ok(engine.calls.slice(callsBefore).every((call) => ['get_site', 'theme_read'].includes(call.name)));
  } finally { await engine.close(); await rm(directory, { recursive: true, force: true }); }
});

test('import resumes a page write whose successful response was lost', async () => {
  const engine = await mockEngine();
  const directory = await mkdtemp(path.join(tmpdir(), 'gefei-resume-'));
  try {
    const project = await loadProject();
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    const changed = structuredClone(project);
    changed.pages[0].description += ' Revised.';
    const call = engine.client.call.bind(engine.client);
    let loseResponse = true;
    engine.client.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'page_upsert' && loseResponse) {
        loseResponse = false;
        throw new Error('Connection lost after saving');
      }
      return result;
    };
    await assert.rejects(importProject(changed, engine.client, 'fixture.example', { write: true, stateDirectory: directory }), /Connection lost/);
    const count = engine.calls.filter((entry) => entry.name === 'page_upsert').length;
    await importProject(changed, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    assert.equal(engine.calls.filter((entry) => entry.name === 'page_upsert').length, count);
    engine.pages[changed.pages[0].path].description = 'Owner edited this remotely';
    engine.pages[changed.pages[0].path].updated_at += 100;
    await assert.rejects(importProject(changed, engine.client, 'fixture.example', { write: true, stateDirectory: directory }), /Remote page changed/);
  } finally { await engine.close(); await rm(directory, { recursive: true, force: true }); }
});

test('explicit import readiness is validated and applied without changing page content', async () => {
  const engine = await mockEngine();
  const directory = await mkdtemp(path.join(tmpdir(), 'gefei-status-'));
  try {
    const project = await loadProject();
    await assert.rejects(importProject(project, engine.client, 'fixture.example', { status: 'published' }), /Import status/);
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    await importProject(project, engine.client, 'fixture.example', { write: true, status: 'ready', stateDirectory: directory });
    assert.ok(Object.values(engine.pages).every((page) => page.status === 'ready'));
    const count = engine.calls.filter((entry) => entry.name === 'page_upsert').length;
    await importProject(project, engine.client, 'fixture.example', { write: true, status: 'ready', stateDirectory: directory });
    assert.equal(engine.calls.filter((entry) => entry.name === 'page_upsert').length, count);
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

test('concurrent import sets share SVG, skips unchanged on rerun, and supports partial paths', async () => {
  const engine = await mockEngine();
  const directory = await mkdtemp(path.join(tmpdir(), 'gefei-concurrent-'));
  try {
    const project = await loadProject();
    const first = await importProject(project, engine.client, 'fixture.example', { write: true, concurrency: 6, stateDirectory: directory });
    assert.equal(first.stats.concurrency, 6);
    assert.equal(first.stats.writtenPages, project.pages.length);
    const brandCall = engine.calls.find((call) => call.name === 'brand_set');
    assert.ok(brandCall.args.icon_asset.startsWith('/_a/'));
    assert.ok(brandCall.args.share_svg.includes('<svg'));
    assert.ok(brandCall.args.share_alt.length > 0);
    const callsAfterFirst = engine.calls.length;
    const second = await importProject(project, engine.client, 'fixture.example', { write: true, concurrency: 6, stateDirectory: directory });
    assert.equal(second.stats.writtenPages, 0);
    assert.equal(second.stats.skippedPages, project.pages.length);
    assert.equal(engine.calls.slice(callsAfterFirst).filter((call) => call.name === 'brand_set').length, 0);
    const changed = structuredClone(project);
    changed.pages.find((page) => page.path === '/').description += ' Fast.';
    const partial = await importProject(changed, engine.client, 'fixture.example', { write: true, paths: ['/'], stateDirectory: directory });
    assert.deepEqual(partial.pages, ['/']);
    assert.equal(partial.stats.writtenPages, 1);
    await assert.rejects(importProject(changed, engine.client, 'fixture.example', { paths: ['/does-not-exist/'], stateDirectory: directory }), /Unknown page path/);
  } finally {
    await engine.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('McpClient retries transient HTTP 503 responses and succeeds', async () => {
  let attempts = 0;
  const fetcher = async (url, options) => {
    attempts++;
    if (attempts < 3) return new Response('Service Unavailable', { status: 503 });
    const message = JSON.parse(options.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { ok: true } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const client = new McpClient('https://fixture.example/mcp', 'fixture', fetcher, { retries: 3, retryDelayMs: 1 });
  assert.deepEqual(await client.request('ping', {}), { ok: true });
  assert.equal(attempts, 3);
});

test('fast mode skips page_read for unchanged local document hashes', async () => {
  const engine = await mockEngine();
  const directory = await mkdtemp(path.join(tmpdir(), 'gefei-fast-'));
  try {
    const project = await loadProject();
    await importProject(project, engine.client, 'fixture.example', { write: true, stateDirectory: directory });
    const callsBeforeFast = engine.calls.length;
    const fastSkip = await importProject(project, engine.client, 'fixture.example', { write: true, fast: true, stateDirectory: directory });
    assert.equal(fastSkip.stats.skippedFastPages, project.pages.length);
    assert.equal(engine.calls.slice(callsBeforeFast).filter((c) => c.name === 'page_read').length, 0);
    assert.equal(engine.calls.slice(callsBeforeFast).filter((c) => c.name === 'page_upsert').length, 0);

    const changed = structuredClone(project);
    changed.pages[0].description += ' Hotfix.';
    changed.pages[0].source.document_sha256 = sha256('changed-doc');
    const callsBeforeOne = engine.calls.length;
    const fastOne = await importProject(changed, engine.client, 'fixture.example', { write: true, fast: true, stateDirectory: directory });
    assert.equal(fastOne.stats.skippedFastPages, project.pages.length - 1);
    assert.equal(fastOne.stats.writtenPages, 1);
    assert.equal(engine.calls.slice(callsBeforeOne).filter((c) => c.name === 'page_upsert').length, 1);
  } finally {
    await engine.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('pureEngine mode bundles style.css, inlines self-contained astro scripts, flags module imports, and skips trailing-slash normalized pages on rerun', async () => {
  const engine = await mockEngine();
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-pure-'));
  const distDir = path.join(temp, 'dist');
  const stateDir = path.join(temp, 'state');
  try {
    await mkdir(path.join(distDir, '_astro'), { recursive: true });
    await mkdir(path.join(distDir, 'images'), { recursive: true });
    await writeFile(path.join(distDir, '_astro/app.css'), 'body{background:url(/images/hero.webp)}');
    await writeFile(path.join(distDir, '_astro/inline.js'), 'console.log("price $1");');
    await writeFile(path.join(distDir, '_astro/ext.js'), 'import { x } from "./dep.js"; console.log(x);');
    await writeFile(path.join(distDir, 'images/hero.webp'), 'webp-bytes');
    const base = await loadProject();
    const homePage = base.pages.find((page) => page.path === '/');
    const aboutPage = base.pages.find((page) => page.path === '/about/');
    const miniProject = {
      ...base,
      site: {
        ...base.site,
        settings: {
          ...base.site.settings,
          data: {
            ...base.site.settings.data,
            migration_fallback: {
              ...base.site.settings.data.migration_fallback,
              source_head: '<link rel="stylesheet" href="/_astro/app.css"><script type="module" src="/_astro/inline.js"></script>',
            },
          },
        },
      },
      pages: [
        {
          ...homePage,
          content: {
            ...homePage.content,
            source_head: '<link rel="stylesheet" href="/_astro/app.css"><script type="module" src="/_astro/inline.js"></script><meta name="x" content="1">',
            html: '<main><img src="/images/hero.webp"></main>',
            document_tail: '<script type="module" src="/_astro/ext.js"></script></html>',
          },
        },
        {
          ...aboutPage,
          content: {
            ...aboutPage.content,
            source_head: '<link rel="stylesheet" href="/_astro/app.css">',
            html: '<main>About body</main>',
          },
        },
      ],
      searchIndex: [{ url: '/', title: 'Home', description: 'Desc', kind: 'page', excerpt: 'Body' }],
    };
    const result = await importProject(miniProject, engine.client, 'fixture.example', {
      write: true,
      status: 'ready',
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(result.pureEngineSummary.enabled, true);
    assert.equal(result.pureEngineSummary.uploadedImages, 1);
    assert.equal(result.pureEngineSummary.searchIndexUploaded, true);
    assert.deepEqual(result.pureEngineSummary.unsupportedAssets, ['/_astro/ext.js']);
    assert.ok(engine.theme['style.css'].content.includes('/_a/hero.webp'));
    assert.ok(!engine.pages['/'].content.source_head.includes('/_astro/app.css'));
    assert.ok(!engine.pages['/'].content.source_head.includes('/_astro/inline.js'));
    assert.ok(engine.pages['/'].content.source_head.includes('price $1'));
    assert.ok(engine.site.settings.data.migration_fallback.source_head.includes('price $1'));
    assert.ok(!engine.site.settings.data.migration_fallback.source_head.includes('/_astro/app.css'));
    const dataPut = engine.calls.find((c) => c.name === 'data_put');
    assert.equal(dataPut.args.collection, 'search');
    assert.equal(dataPut.args.items[0].key, 'index');
    assert.equal(dataPut.args.items[0].value.length, 1);

    // Simulate engine normalizing trailing slashes on stored page records.
    engine.pages['/about/'].path = '/about';
    const rerun = await importProject(miniProject, engine.client, 'fixture.example', {
      write: true,
      status: 'ready',
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(rerun.stats.writtenPages, 0);
    assert.equal(rerun.stats.skippedPages, 2);
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});

test('pureEngine sets data-pure-engine, hoists data-site-style, clears deleted faq, invalidates fast cache on asset change, and uses immutable chunk keys', async () => {
  const engine = await mockEngine({ hashedUploads: true });
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-contracts-'));
  const distDir = path.join(temp, 'dist');
  const stateDir = path.join(temp, 'state');
  try {
    await mkdir(path.join(distDir, 'images'), { recursive: true });
    const heroFile = path.join(distDir, 'images/hero.webp');
    await writeFile(heroFile, 'webp-v1');
    const base = await loadProject();
    const home = structuredClone(base.pages.find((p) => p.path === '/'));
    home.content.source_head = '<style data-site-style="modules">.wm-card{padding:1rem;}</style>';
    home.content.html = '<main><img src="/images/hero.webp"><p>Hello</p></main>';
    home.content.faq = [{ q: 'Q1?', a: 'A1.' }];
    home.source = { ...home.source, document_sha256: sha256('doc-v1') };

    const mini = {
      ...base,
      pages: [home],
      searchIndex: [],
    };

    await importProject(mini, engine.client, 'fixture.example', {
      write: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.match(engine.pages['/'].content.html_attributes, /\bdata-pure-engine="1"/);
    assert.ok(!engine.pages['/'].content.source_head.includes('data-site-style="modules"'));
    assert.ok(engine.theme['style.css'].content.includes('.wm-card'));
    assert.deepEqual(engine.pages['/'].content.faq, [{ q: 'Q1?', a: 'A1.' }]);
    assert.ok(engine.site.settings.head_html.includes('<meta name="existing">'));

    // Remove compiler-owned FAQ -> must be deleted remotely instead of lingering.
    const noFaq = structuredClone(mini);
    delete noFaq.pages[0].content.faq;
    noFaq.pages[0].source.document_sha256 = sha256('doc-v2');
    await importProject(noFaq, engine.client, 'fixture.example', {
      write: true,
      fast: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(engine.pages['/'].content.faq, undefined);

    // Replace referenced image bytes without changing document_sha256 -> fast mode must re-upsert page!
    await writeFile(heroFile, 'webp-v2-updated');
    const fastAssetUpdate = await importProject(noFaq, engine.client, 'fixture.example', {
      write: true,
      fast: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(fastAssetUpdate.stats.skippedFastPages, 0);
    assert.equal(fastAssetUpdate.stats.uploadedAssets, 1);
    assert.equal(fastAssetUpdate.stats.writtenPages, 1);
    assert.match(engine.pages['/'].content.html, /\/_a\/u\d+-hero\.webp/);

    // Edit page.content.faq without changing document_sha256 -> computePageSyncHash & --fast must re-upsert!
    const faqOnlyEdit = structuredClone(noFaq);
    faqOnlyEdit.pages[0].content.faq = [{ q: 'Locale FAQ Q?', a: 'Locale FAQ A.' }];
    assert.notEqual(computePageSyncHash(faqOnlyEdit.pages[0]), computePageSyncHash(noFaq.pages[0]));
    const fastFaqRes = await importProject(faqOnlyEdit, engine.client, 'fixture.example', {
      write: true,
      fast: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(fastFaqRes.stats.skippedFastPages, 0);
    assert.deepEqual(engine.pages['/'].content.faq, [{ q: 'Locale FAQ Q?', a: 'Locale FAQ A.' }]);

    // Upload non-empty searchIndex, then clear it when searchIndex becomes empty [].
    const withSearch = structuredClone(faqOnlyEdit);
    withSearch.searchIndex = [{ url: '/', title: 'Home', description: 'Desc', kind: 'page', excerpt: 'Hello' }];
    const s1 = await importProject(withSearch, engine.client, 'fixture.example', {
      write: true,
      fast: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(s1.pureEngineSummary.searchIndexUploaded, true);
    const clearedSearch = structuredClone(withSearch);
    clearedSearch.searchIndex = [];
    const s2 = await importProject(clearedSearch, engine.client, 'fixture.example', {
      write: true,
      fast: true,
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(s2.pureEngineSummary.searchIndexUploaded, true);
    const searchPuts = engine.calls.filter((c) => c.name === 'data_put' && c.args.collection === 'search');
    assert.deepEqual(searchPuts.at(-1)?.args.items[0].value, []);

    // findChunkBoundaries picks nearest closing tag after targetOffset rather than distant </section>.
    const nearParaHtml = `<main><p>${'x'.repeat(9_000)}</p><p>${'y'.repeat(40_000)}</p><section>${'z'.repeat(120_000)}</section></main>`;
    const bounds = findChunkBoundaries(nearParaHtml, 8_000);
    assert.ok(bounds && bounds.extractStart < 15_000, `Expected nearest </p> boundary (<15000), got ${bounds?.extractStart}`);

    // Oversized HTML uses immutable content-addressed chunk keys <= 64 chars matching KEY_RE.
    const chunkKeys = [];
    const chunkClient = {
      async call(tool, args) {
        if (tool === 'data_put') {
          for (const item of args.items) chunkKeys.push(item.key);
        }
        return { ok: true };
      },
    };
    const bigSection = '<section>' + 'A'.repeat(260_000) + '</section><section>' + 'B'.repeat(260_000) + '</section>';
    const chunked = await offloadOversizedHtml(
      '/guides/very-long-slug-that-used-to-collide-or-cache-stale-chunks/',
      { content: { html: `<main><section>Intro</section>${bigSection}</main>` } },
      chunkClient,
      's_fixture',
    );
    assert.ok(chunkKeys.length >= 2);
    for (const key of chunkKeys) {
      assert.match(key, /^[a-z0-9][a-z0-9_-]{0,63}$/);
    }
    assert.ok(Buffer.byteLength(JSON.stringify(chunked.content), 'utf8') <= 460_000);

    // Indexable pages (noindex: false) refuse silent core-content chunking unless data-gf-offload or allowChunking: true.
    await assert.rejects(
      offloadOversizedHtml(
        '/guides/core-seo-article/',
        { noindex: false, content: { html: `<main><section>Intro</section>${bigSection}</main>` } },
        chunkClient,
        's_fixture',
      ),
      /Refusing to silently offload indexable page/,
    );
    const allowedChunked = await offloadOversizedHtml(
      '/guides/core-seo-article/',
      { noindex: false, content: { html: `<main><section>Intro</section>${bigSection}</main>` } },
      chunkClient,
      's_fixture',
      null,
      { allowChunking: true },
    );
    assert.ok(allowedChunked.content.html.includes('data-gf-chunks='));

    const explicitAppendix = await offloadOversizedHtml(
      '/guides/appendix-article/',
      {
        noindex: false,
        content: { html: `<main><article><h2>Core Answer</h2><p>Keep in SSR HTML.</p></article><div data-gf-offload>${bigSection}</div></main>` },
      },
      chunkClient,
      's_fixture',
    );
    assert.ok(explicitAppendix.content.html.includes('<h2>Core Answer</h2>'));
    assert.ok(explicitAppendix.content.html.includes('data-gf-chunks='));
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});

test('v1.6.0 pureEngine hoists data-site-script and /scripts/*.js into theme/script.js, transforms default_page_envelope, preserves language hosts, trims oversized searchIndex, and excludes draft/off pages', async () => {
  const engine = await mockEngine();
  engine.site.settings.languages = [
    { code: 'en', label: 'EN' },
    { code: 'ja', label: 'JA', path: '/ja', host: 'ja.fixture.example' },
  ];
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-v160-'));
  const distDir = path.join(temp, 'dist');
  const stateDir = path.join(temp, 'state');
  try {
    await mkdir(path.join(distDir, 'scripts'), { recursive: true });
    await writeFile(path.join(distDir, 'scripts/shared-widget.js'), 'window.__sharedWidgetLoaded = true;');
    const base = await loadProject();
    const home = structuredClone(base.pages.find((p) => p.path === '/'));
    const draftPage = structuredClone(base.pages.find((p) => p.path === '/about/'));
    const offPage = { ...structuredClone(draftPage), path: '/retired/' };
    const hoistedTag = '<script is:inline data-site-script="search-ui">window.__hoistedSearch = 1;</script>';
    const extScriptTag = '<script src="/scripts/shared-widget.js"></script>';

    home.content.html = `<main><p>Home</p>${hoistedTag}${extScriptTag}<script is:inline>window.__pageLocal = 1;</script></main>`;
    draftPage.content.html = `<main><p>Draft</p>${hoistedTag}</main>`;
    offPage.content.html = `<main><p>Off</p>${hoistedTag}</main>`;

    // Pre-populate draft and off remote pages so status is preserved when importing without forced status.
    engine.pages['/about/'] = { path: '/about/', status: 'draft', updated_at: 1, content: {} };
    engine.pages['/retired/'] = { path: '/retired/', status: 'off', updated_at: 1, content: {} };

    const mini = {
      ...base,
      site: {
        ...base.site,
        settings: {
          ...base.site.settings,
          languages: [
            { code: 'en', label: 'EN' },
            { code: 'ja', label: 'JA', path: '/ja' },
          ],
          data: {
            ...base.site.settings.data,
            default_page_envelope: {
              html_attributes: ' lang="en"',
              body_attributes: ' class="antialiased"',
              source_head: `${hoistedTag}<script>window.__keepTheme = 1;</script>`,
              document_tail: '</html>',
            },
          },
        },
      },
      pages: [home, draftPage, offPage],
      searchIndex: [
        { url: '/', title: 'Home', description: 'Live home', kind: 'page', excerpt: 'Live' },
        { url: '/about/', title: 'About Draft', description: 'Draft', kind: 'page', excerpt: 'Draft' },
        { url: '/retired/', title: 'Retired Off', description: 'Off', kind: 'page', excerpt: 'Off' },
      ],
    };

    const res = await importProject(mini, engine.client, 'fixture.example', {
      write: true,
      defaultStatus: 'ready',
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    assert.equal(res.pureEngineSummary.hoistedSiteScripts, true);
    assert.ok(engine.theme['script.js']?.content.includes('window.__hoistedSearch = 1;'));
    assert.ok(engine.theme['script.js']?.content.includes('window.__sharedWidgetLoaded = true;'));
    assert.equal((engine.theme['script.js'].content.match(/window\.__hoistedSearch/g) || []).length, 1);
    assert.ok(!engine.pages['/'].content.html.includes('data-site-script="search-ui"'));
    assert.ok(!engine.pages['/'].content.html.includes('/scripts/shared-widget.js'));
    assert.ok(engine.pages['/'].content.html.includes('window.__pageLocal = 1;'));

    const envOut = engine.site.settings.data.default_page_envelope;
    assert.match(envOut.html_attributes, /\bdata-pure-engine="1"/);
    assert.ok(!envOut.source_head.includes('data-site-script="search-ui"'));
    assert.ok(envOut.source_head.includes('window.__keepTheme = 1;'));

    // Remote custom language host preserved during settings merge.
    assert.equal(engine.site.settings.languages.find((l) => l.code === 'ja')?.host, 'ja.fixture.example');

    // Uploaded search index excludes draft (/about/) and off (/retired/) pages!
    const searchPuts = engine.calls.filter((c) => c.name === 'data_put' && c.args.collection === 'search');
    assert.deepEqual(searchPuts.at(-1)?.args.items[0].value.map((x) => x.url), ['/']);

    // Standalone syncSearchIndex also honors excludePaths.
    const syncRes = await syncSearchIndex(mini, engine.client, 's_fixture', {
      stateDirectory: stateDir,
      excludePaths: ['/'],
    });
    assert.equal(syncRes.uploaded, true);
    assert.equal(syncRes.count, 0);

    // computePageSyncHash invalidates when hoisted scriptJs changes.
    const hashA = computePageSyncHash(home, { pureEngine: true, pureResources: { hoistSiteScripts: true, scriptJs: 'a()' } });
    const hashB = computePageSyncHash(home, { pureEngine: true, pureResources: { hoistSiteScripts: true, scriptJs: 'b()' } });
    assert.notEqual(hashA, hashB);

    // fitSearchIndexPayload trims >250KB payloads down to <=245KB.
    const hugeEntries = Array.from({ length: 950 }, (_, idx) => ({
      url: `/guides/entry-${idx}/`,
      title: `Guide Entry Number ${idx}`,
      description: 'Detailed guide description.',
      kind: 'post',
      excerpt: 'E'.repeat(200),
    }));
    assert.ok(JSON.stringify(hugeEntries).length > 250_000);
    const fitted = fitSearchIndexPayload(hugeEntries);
    assert.ok(JSON.stringify(fitted).length <= 245_000);
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});

test('importProject forwards settings.rss: true when unset remotely and preserves explicit remote opt-out', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-rss-import-'));
  const engine = await mockEngine();
  try {
    const base = await loadProject();
    const home = structuredClone(base.pages.find((p) => p.path === '/'));
    const mini = {
      ...base,
      site: {
        ...base.site,
        settings: {
          ...base.site.settings,
          rss: true,
        },
      },
      pages: [home],
      searchIndex: [],
    };

    await importProject(mini, engine.client, 'fixture.example', {
      write: true,
      defaultStatus: 'ready',
      stateDirectory: path.join(temp, 's1'),
    });
    assert.equal(engine.site.settings.rss, true);

    engine.site.settings.rss = false;
    await importProject(mini, engine.client, 'fixture.example', {
      write: true,
      defaultStatus: 'ready',
      stateDirectory: path.join(temp, 's2'),
    });
    assert.equal(engine.site.settings.rss, false);
  } finally {
    await engine.close();
    await rm(temp, { recursive: true, force: true });
  }
});
