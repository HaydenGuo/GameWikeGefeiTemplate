import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  buildDefaultPageEnvelope,
  buildSearchIndex,
  buildSiteLanguages,
  extractMetaContent,
  minifyInlineScripts,
  resolveTemplateOrigin,
  shouldEnableNativeRss,
  splitDocument,
  splitForExport,
} from '../export.mjs';
import { importProject } from '../lib/import.mjs';
import { McpClient } from '../lib/mcp.mjs';
import { loadProject, renderPage, sha256 } from '../lib/project.mjs';

test('splitDocument preserves CollectionPage/ItemList/Article schemas while stripping WebSite/FAQPage and hoisting Google Fonts', () => {
  const html = `<!DOCTYPE html><html lang="en"><head>
    <title>Test Hub</title>
    <meta name="description" content="Hub description." />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600&display=swap" />
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Wiki"}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Wiki"}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"CollectionPage","name":"Hub","about":{"@id":"https://wiki.example/#videogame"}}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","itemListElement":[]}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}</script>
  </head><body><main><h1>Test Hub</h1></main></body></html>`;

  const doc = splitDocument(html);
  assert.equal(doc.fontLinks.length, 2);
  assert.ok(!doc.presentationHead.includes('fonts.googleapis.com'));
  assert.ok(!doc.presentationHead.includes('"@type":"WebSite"'));
  assert.ok(!doc.presentationHead.includes('"@type":"FAQPage"'));
  assert.ok(doc.presentationHead.includes('"@type":"Organization"'));
  assert.ok(doc.presentationHead.includes('"@type":"CollectionPage"'));
  assert.ok(doc.presentationHead.includes('"@type":"ItemList"'));
  assert.ok(doc.presentationHead.includes('"@type":"BreadcrumbList"'));
});

test('QuickLookupTable micro-tool survives splitDocument -> pure-engine import -> renderPage and filters rows in DOM', async () => {
  const astroSrc = await readFile(path.resolve(process.cwd(), 'src/components/mdx/QuickLookupTable.astro'), 'utf8');
  const scriptMatch = astroSrc.match(/<script is:inline>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'QuickLookupTable must define an inline hydration script');
  const inlineScript = scriptMatch[1].trim();

  const samplePageHtml = `<!DOCTYPE html><html lang="en"><head>
    <title>Controls Lookup</title>
    <meta name="description" content="Instant controls lookup table." />
    <meta property="og:type" content="article" />
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Controls Lookup","about":{"@id":"https://fixture.example/#videogame"}}</script>
  </head><body><main>
    <h1>Controls Lookup</h1>
    <section data-quick-lookup>
      <input type="search" data-ql-search />
      <select data-ql-category><option value="all">All</option><option value="dozer">dozer</option><option value="winch">winch</option></select>
      <table id="controls-table"><tbody>
        <tr data-ql-row data-ql-category="dozer" data-ql-text="auto grade j dozer"><td>Auto-Grade</td><td>J</td></tr>
        <tr data-ql-row data-ql-category="winch" data-ql-text="reel winch x chain"><td>Reel Winch</td><td>X</td></tr>
      </tbody></table>
      <p class="hidden" data-ql-empty>No matching entries.</p>
    </section>
    <script is:inline>${inlineScript}</script>
  </main></body></html>`;

  const doc = splitDocument(samplePageHtml);
  assert.ok(doc.presentationHead.includes('"@type":["Article","BlogPosting"]'));
  assert.ok(doc.body.includes('data-quick-lookup'));
  assert.ok(doc.body.includes(inlineScript));

  // Verify pure-engine import retains Article JSON-LD and micro-tool script/attributes intact.
  const theme = {};
  const pages = {};
  const site = { id: 's_fixture', domain: 'fixture.example', settings: { data: {} } };
  let clock = 1;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('Content-Type', 'application/json');
    if (request.url?.startsWith('/upload')) {
      const nameParam = new URL(request.url, 'http://local').searchParams.get('name') || 'hero.webp';
      response.end(JSON.stringify({ url: `/_a/${nameParam}` }));
      return;
    }
    const msg = JSON.parse(body);
    if (msg.method === 'notifications/initialized') { response.writeHead(202); response.end(); return; }
    const reply = (result) => response.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    if (msg.method === 'initialize') { reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } }); return; }
    const { name, arguments: args } = msg.params;
    const fail = (code) => reply({ content: [{ type: 'text', text: `${code}: err` }], isError: true });
    const ok = (val) => reply({ content: [{ type: 'text', text: JSON.stringify(val) }] });
    switch (name) {
      case 'get_site': ok({ site }); break;
      case 'update_site': Object.assign(site, args); ok({ saved: true }); break;
      case 'theme_read': theme[args.path] ? ok(theme[args.path]) : fail('not_found'); break;
      case 'page_read': pages[args.path] ? ok({ page: pages[args.path] }) : fail('not_found'); break;
      case 'asset_upload_url': ok({ upload_url: `http://127.0.0.1:${server.address().port}/upload?name=${encodeURIComponent(args.name || 'hero.webp')}` }); break;
      case 'theme_put': theme[args.path] = { sha: sha256(args.content), content: args.content }; ok(theme[args.path]); break;
      case 'page_upsert': pages[args.path] = { ...args, updated_at: clock++ }; ok({ saved: true }); break;
      default: ok({ saved: true });
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const temp = await mkdtemp(path.join(tmpdir(), 'gefei-lookup-'));
  try {
    const distDir = path.join(temp, 'dist');
    const stateDir = path.join(temp, 'state');
    await mkdir(path.join(distDir, 'images'), { recursive: true });
    await writeFile(path.join(distDir, 'images/hero.webp'), 'bytes');
    const base = await loadProject();
    const homePage = base.pages.find((p) => p.path === '/');
    const miniProject = {
      ...base,
      pages: [
        homePage,
        {
          path: '/fixes/controls-lookup/',
          kind: 'post',
          template: 'page.html',
          title: 'Controls Lookup',
          description: doc.description,
          noindex: false,
          content: {
            html: doc.body,
            source_head: doc.presentationHead,
            document_tail: doc.documentTail,
            html_attributes: doc.htmlAttributes,
            body_attributes: doc.bodyAttributes,
            image: '/images/hero.webp',
          },
        },
      ],
      searchIndex: [{ url: '/fixes/controls-lookup/', title: 'Controls Lookup', description: doc.description, kind: 'post', excerpt: 'Controls' }],
    };
    const client = new McpClient(`http://127.0.0.1:${server.address().port}/mcp`, 'fixture');
    await client.initialize();
    await importProject(miniProject, client, 'fixture.example', {
      write: true,
      status: 'ready',
      pureEngine: true,
      distDir,
      stateDirectory: stateDir,
    });
    const uploaded = pages['/fixes/controls-lookup/'];
    assert.ok(uploaded, 'Controls lookup page must be uploaded');
    assert.ok(uploaded.content.source_head.includes('"@type":["Article","BlogPosting"]'));
    assert.ok(uploaded.content.html.includes('data-quick-lookup'));
    const rendered = renderPage(miniProject, uploaded);
    assert.ok(rendered.includes('data-ql-search'));

    // Execute the extracted inline script in vm against a lightweight DOM mock.
    const listeners = {};
    const makeEl = (attrs = {}, extra = {}) => ({
      dataset: {},
      hidden: false,
      value: extra.value || '',
      classList: { toggle(_cls, force) { this.hiddenState = force; }, hiddenState: true },
      getAttribute(k) { return attrs[k] ?? null; },
      addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
    });
    const searchEl = makeEl({}, { value: '' });
    const catEl = makeEl({}, { value: 'all' });
    const emptyEl = makeEl();
    const rowDozer = makeEl({ 'data-ql-category': 'dozer', 'data-ql-text': 'auto grade j dozer' });
    const rowWinch = makeEl({ 'data-ql-category': 'winch', 'data-ql-text': 'reel winch x chain' });
    const rootEl = {
      dataset: {},
      querySelector(sel) {
        if (sel === '[data-ql-search]') return searchEl;
        if (sel === '[data-ql-category]') return catEl;
        if (sel === '[data-ql-empty]') return emptyEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-ql-row]') return [rowDozer, rowWinch];
        return [];
      },
      addEventListener() {},
    };
    vm.runInNewContext(inlineScript, {
      document: { querySelectorAll: (s) => (s === '[data-quick-lookup]' ? [rootEl] : []) },
      navigator: {},
      setTimeout,
    });
    assert.equal(rootEl.dataset.qlReady, '1');
    searchEl.value = 'winch';
    listeners.input.forEach((fn) => fn());
    assert.equal(rowDozer.hidden, true);
    assert.equal(rowWinch.hidden, false);
    assert.equal(emptyEl.classList.hiddenState, true);

    searchEl.value = 'nonexistent';
    listeners.input.forEach((fn) => fn());
    assert.equal(rowDozer.hidden, true);
    assert.equal(rowWinch.hidden, true);
    assert.equal(emptyEl.classList.hiddenState, false);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(temp, { recursive: true, force: true });
  }
});

test('splitDocument preserves apostrophes inside double-quoted meta description', () => {
  const html = `<!DOCTYPE html><html lang="en"><head>
    <title>Artificer's Orb Guide</title>
    <meta name="description" content="How Artificer's Orb and Tradition's Boon work in PoE2 1.0." />
  </head><body><main><h1>Artificer's Orb</h1></main></body></html>`;

  const doc = splitDocument(html);
  assert.equal(doc.description, "How Artificer's Orb and Tradition's Boon work in PoE2 1.0.");
});

test('splitDocument hoists FAQPage mainEntity items into doc.faq while stripping FAQPage JSON-LD', () => {
  const html = `<!DOCTYPE html><html lang="en"><head>
    <title>Atlas Tree Guide</title>
    <meta name="description" content="Atlas guide." />
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How do you earn Atlas points?',
          acceptedAnswer: { '@type': 'Answer', text: 'Complete corrupted nexus maps and tier objectives.' },
        },
      ],
    })}</script>
  </head><body><main><h1>Atlas Tree Guide</h1></main></body></html>`;

  const doc = splitDocument(html);
  assert.deepEqual(doc.faq, [
    { q: 'How do you earn Atlas points?', a: 'Complete corrupted nexus maps and tier objectives.' },
  ]);
  const { source, content } = splitForExport(html, { faq: doc.faq });
  assert.ok(!source.presentationHead.includes('"@type":"FAQPage"'));
  assert.deepEqual(content.faq, doc.faq);
});

test('extractMetaContent is attribute-order independent and buildSearchIndex scopes excerpt to <main> with locale', () => {
  const html = `<!DOCTYPE html><html lang="ja"><head>
    <title>Reversed Meta</title>
    <meta content="Reversed description with 'quotes'." name="description" />
    <meta content="article" property="og:type" />
  </head><body><header><nav>Global Navigation Links Skip To Content</nav></header><main><h1>Main Heading</h1><p>Focused main body answer.</p></main></body></html>`;
  const doc = splitDocument(html);
  assert.equal(doc.description, "Reversed description with 'quotes'.");
  assert.equal(doc.article, true);
  assert.equal(extractMetaContent('<meta content="max-image-preview:large" name="robots">', 'robots'), 'max-image-preview:large');

  const idx = buildSearchIndex([{
    path: '/ja/guides/test/',
    title: 'Reversed Meta',
    description: doc.description,
    kind: 'post',
    noindex: false,
    content: { html: doc.body, html_attributes: doc.htmlAttributes },
  }]);
  assert.equal(idx.length, 1);
  assert.equal(idx[0].locale, 'ja');
  assert.ok(!idx[0].excerpt.includes('Global Navigation Links'));
  assert.ok(idx[0].excerpt.includes('Main Heading Focused main body answer.'));
});

test('splitDocument ignores commented meta/title tags, matches uppercase NOINDEX, and resolveTemplateOrigin honors scaffold keys without leaking parent git HEAD', async () => {
  const html = `<!DOCTYPE html><html lang="en"><head>
    <!-- <title>Commented Out Draft Title</title><meta name="robots" content="index,follow" /><meta name="description" content="Wrong commented desc" /> -->
    <title>Active Live Title</title>
    <meta name="description" content="Active live description." />
    <meta name="robots" content="NOINDEX, FOLLOW" />
  </head><body><main><p>Body</p></main></body></html>`;
  const doc = splitDocument(html);
  assert.equal(doc.title, 'Active Live Title');
  assert.equal(doc.description, 'Active live description.');
  assert.equal(doc.noindex, true);

  const nestedNoGit = await mkdtemp(path.join(process.cwd(), '.tmp-origin-test-'));
  try {
    const withoutFile = await resolveTemplateOrigin(nestedNoGit);
    assert.equal(withoutFile.source_commit, 'unknown');

    await writeFile(
      path.join(nestedNoGit, '.template-origin.json'),
      JSON.stringify({ repo: 'HaydenGuo/GameWikeGefeiTemplate', commit_sha: 'd3b8c8a0adc8' }),
      'utf8',
    );
    const withScaffoldKeys = await resolveTemplateOrigin(nestedNoGit);
    assert.equal(withScaffoldKeys.source_template, 'HaydenGuo/GameWikeGefeiTemplate');
    assert.equal(withScaffoldKeys.source_commit, 'd3b8c8a0adc8');
  } finally {
    await rm(nestedNoGit, { recursive: true, force: true });
  }
});

test('v1.6.0 export contracts: unified Article/BlogPosting + author, full ISO timestamps, default_page_envelope, multilingual languages, and cloak-safe search literal', async () => {
  const sameDateHtml = `<!DOCTYPE html><html lang="en"><head>
    <title>Boss Guide</title>
    <meta name="description" content="Verified boss breakdown." />
    <meta property="og:type" content="article" />
    <meta property="article:published_time" content="2026-08-09T12:34:56.000Z" />
    <meta property="article:modified_time" content="2026-08-09T12:34:56.000Z" />
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'Boss Guide',
      author: { '@type': 'Person', name: 'Anvil Researcher' },
      about: { '@id': 'https://wiki.example/#videogame' },
    })}</script>
  </head><body><main><h1>Boss Guide</h1></main></body></html>`;
  const sameDateDoc = splitDocument(sameDateHtml);
  assert.equal(sameDateDoc.author, 'Anvil Researcher');
  assert.equal(sameDateDoc.published, '2026-08-09T12:34:56.000Z');
  assert.equal(sameDateDoc.modified, '');
  assert.match(sameDateDoc.presentationHead, /["']@type["']\s*:\s*\[?[^\]}]*["']BlogPosting["']/);
  assert.ok(sameDateDoc.presentationHead.includes('"#videogame"') || sameDateDoc.presentationHead.includes('/#videogame'));

  const updatedHtml = sameDateHtml.replace(
    'property="article:modified_time" content="2026-08-09T12:34:56.000Z"',
    'property="article:modified_time" content="2026-09-01T08:00:00.000Z"',
  );
  const updatedDoc = splitDocument(updatedHtml);
  assert.equal(updatedDoc.published, '2026-08-09T12:34:56.000Z');
  assert.equal(updatedDoc.modified, '2026-09-01T08:00:00.000Z');

  const envelope = buildDefaultPageEnvelope([
    {
      path: '/bosses/emberfang/',
      kind: 'post',
      noindex: false,
      content: {
        html_attributes: ' lang="en" class="dark"',
        body_attributes: ' class="antialiased"',
        source_head: `${sameDateDoc.presentationHead}<link rel="preload" as="image" href="/_astro/cover.webp" fetchpriority="high"><script>window.__themeInit=1;</script>`,
        document_tail: '</html>',
      },
    },
  ]);
  assert.ok(envelope);
  assert.ok(!envelope.source_head.includes('application/ld+json'));
  assert.ok(!envelope.source_head.includes('rel="preload"'));
  assert.ok(envelope.source_head.includes('window.__themeInit=1'));

  assert.equal(
    buildSiteLanguages([
      { path: '/', content: { html_attributes: ' lang="en"' } },
      { path: '/faq/', content: { html_attributes: ' lang="en"' } },
      { path: '/bosses/emberfang/', content: { html_attributes: ' lang="en"' } },
    ], 'en'),
    undefined,
  );
  assert.deepEqual(
    buildSiteLanguages([
      { path: '/', content: { html_attributes: ' lang="en"' } },
      { path: '/ja/', content: { html_attributes: ' lang="ja"' } },
      { path: '/zh/guides/start/', content: { html_attributes: ' lang="zh-CN"' } },
    ], 'en'),
    [
      { code: 'en', label: 'EN' },
      { code: 'ja', label: 'JA', path: '/ja' },
      { code: 'zh', label: 'ZH', path: '/zh' },
    ],
  );
  assert.deepEqual(
    buildSiteLanguages([
      { path: '/en/', content: { html_attributes: ' lang="en"' } },
    ], 'en'),
    [{ code: 'en', label: 'EN', path: '/en' }],
  );

  const searchAstro = await readFile(path.resolve(process.cwd(), 'src/components/header/SearchButton.astro'), 'utf8');
  const minifiedSearch = minifyInlineScripts(searchAstro);
  const matches = [...minifiedSearch.matchAll(/(.?)\/_d\/search\/index/g)];
  assert.ok(matches.length >= 1, 'SearchButton.astro must reference /_d/search/index');
  for (const m of matches) {
    assert.match(m[1], /^['"]$/, `Expected quote before /_d/search/index after minification, got "${m[1]}"`);
  }
});

test('shouldEnableNativeRss enables site.settings.rss only when dist/rss.xml and publishable posts exist', async () => {
  const tempDist = await mkdtemp(path.join(tmpdir(), 'gefei-rss-export-'));
  try {
    const postPage = { path: '/guides/start/', kind: 'post', noindex: false };
    const noindexPost = { path: '/guides/draft/', kind: 'post', noindex: true };
    const normalPage = { path: '/about/', kind: 'page', noindex: false };

    assert.equal(await shouldEnableNativeRss(tempDist, [postPage]), false);

    await writeFile(path.join(tempDist, 'rss.xml'), '<rss version="2.0"></rss>', 'utf8');
    assert.equal(await shouldEnableNativeRss(tempDist, [normalPage, noindexPost]), false);
    assert.equal(await shouldEnableNativeRss(tempDist, [normalPage, postPage]), true);
  } finally {
    await rm(tempDist, { recursive: true, force: true });
  }
});
