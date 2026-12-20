import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProject, auditProject, auditPageQuality, renderPage, projectRoot, pruneCssBlock, collectPureEngineResources, computeThemeSimilarity } from '../lib/project.mjs';
import { routeRequest } from '../worker.mjs';

const project = await loadProject();

test('all migrated documents preserve the source body, presentation head and root attributes', async () => {
  assert.equal(project.site.settings.trailing_slash, true);
  for (const page of project.pages.filter((page) => /^\/(?:privacy-policy|terms-of-service|copyright)\/$/.test(page.path))) assert.equal(page.kind, 'legal', page.path);
  assert.deepEqual(await auditProject(project), { pages: project.pages.length, sourceDocuments: project.pages.length + 1, bodyAndPresentationHead: 'identical' });
  for (const page of project.pages) {
    const html = renderPage(project, page);
    assert.ok(html.includes(`<html${page.content.html_attributes}>`));
    assert.ok(html.includes(`<body${page.content.body_attributes}>`));
  }
});

test('worker serves original scripts, Pagefind indexes and images while the engine owns HTML and SEO endpoints', async () => {
  const env = { ASSETS: { fetch: () => new Response('asset') }, GEFEISITES: { fetch: () => new Response('engine') } };
  for (const pathname of ['/pagefind/pagefind-ui.js', '/images/hero.webp', '/brand-mark-512.png']) assert.equal(await (await routeRequest(new Request(`https://wiki.example${pathname}`), env)).text(), 'asset');
  for (const pathname of ['/', '/guides/beginner-guide/', '/privacy-policy/', '/robots.txt', '/sitemap.xml', '/rss.xml']) assert.equal(await (await routeRequest(new Request(`https://wiki.example${pathname}`), env)).text(), 'engine');
});

test('native engine renders the migration slots without changing the source body', { skip: !process.env.GEFEISITES_RENDERER }, async () => {
  const engine = await import(pathToFileURL(process.env.GEFEISITES_RENDERER).href);
  for (const page of project.pages) {
    const data = { content: page.content, site: { data: project.site.settings.data } };
    const content = engine.render(engine.parse(project.theme['page.html']), data);
    const html = engine.render(engine.parse(project.theme['layout.html']), data, { slots: { head: '', content, body_end: '' } });
    assert.equal(content, page.content.html, page.path);
    assert.ok(html.includes(page.content.source_head), page.path);
    assert.ok(html.endsWith(page.content.document_tail), page.path);
  }
  const data404 = { content: {}, site: { data: project.site.settings.data } };
  const content404 = engine.render(engine.parse(project.theme['404.html']), data404);
  assert.equal(content404, project.notFound.content.html);
  const html404 = engine.render(engine.parse(project.theme['layout.html']), data404, { slots: { content: content404 } });
  assert.ok(html404.includes(project.notFound.content.source_head));
  assert.ok(html404.includes(`<body${project.notFound.content.body_attributes}>`));

  const home = project.pages[0];
  const controlHtml = engine.render(engine.parse(project.theme['layout.html']), { content: home.content, site: { data: project.site.settings.data } }, { slots: { head: '', content: home.content.html, body_end: '' } });
  assert.ok(!controlHtml.includes('data-gf-ab-css') && !controlHtml.includes('id="gf-ab-patch"'));
  const variantHtml = engine.render(engine.parse(project.theme['layout.html']), {
    content: { ...home.content, ab_css: 'h1{color:red}', ab_patch: '{"text":{"h1":"Variant"}}' },
    site: { data: project.site.settings.data },
  }, { slots: { head: '', content: home.content.html, body_end: '' } });
  assert.ok(variantHtml.includes('<style data-gf-ab-css>h1{color:red}</style>'));
  assert.ok(variantHtml.includes('<script type="application/json" id="gf-ab-patch">{"text":{"h1":"Variant"}}</script>'));
  assert.ok(variantHtml.includes('data-gf-ab-runner'));
  assert.ok(variantHtml.endsWith(home.content.document_tail));
});

test('export includes homepage home_type, post dates, share SVG, PVUV bridge, A/B slot, and normalized ImageMetadata components', async () => {
  const home = project.pages.find((page) => page.path === '/');
  assert.equal(home?.content?.home_type, 'index');
  for (const eventName of ['homepage_nav_click', 'wiki_search_use', 'wiki_toc_click', 'wiki_deep_read']) {
    assert.ok(home.content.html.includes(eventName), `Homepage HTML missing PVUV event ${eventName}`);
  }
  assert.ok(!renderPage(project, home).includes('gf-ab-patch'));
  const variantRendered = renderPage(project, {
    ...home,
    content: { ...home.content, ab_css: 'body{}', ab_patch: '{"text":{"h1":"B"}}' },
  });
  assert.ok(variantRendered.includes('<style data-gf-ab-css>body{}</style>'));
  assert.ok(variantRendered.includes('id="gf-ab-patch"'));
  const posts = project.pages.filter((page) => page.kind === 'post');
  assert.ok(posts.length > 0);
  const isoDateRe = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
  assert.ok(posts.some((post) => isoDateRe.test(post.content?.published || '')));
  assert.ok(posts.some((post) => isoDateRe.test(post.content?.modified || '')));
  assert.ok(project.shareSvg.includes('<svg') && project.shareSvg.includes('width="1200"') && project.shareSvg.includes('height="630"'));
  assert.ok(project.shareAlt.length > 0);
  for (const rel of ['src/components/home/PlayerDecisionGuide.astro', 'src/components/home/ExploreModules.astro']) {
    const source = await readFile(path.join(projectRoot, rel), 'utf8');
    assert.ok(source.includes("import('astro').ImageMetadata"), `${rel} should type ImageMetadata`);
    assert.ok(source.includes('typeof ') && source.includes('.src'), `${rel} should normalize ImageMetadata to .src`);
  }
});

test('auditPageQuality flags empty h2 sections, empty tbody, unbalanced parens, and placeholder copy', () => {
  assert.deepEqual(
    auditPageQuality({
      path: '/bad/',
      description: 'Truncated text (Mixed: 1',
      content: { html: '<main><h2>Empty Section</h2><h2>Next</h2><p>TODO finish this</p><table><tbody></tbody></table></main>' },
    }),
    [
      '/bad/: unbalanced parentheses in description',
      '/bad/: empty <h2> section (Empty Section)',
      '/bad/: empty <tbody></table>',
      '/bad/: placeholder copy matched ((?<![A-Za-z0-9_])(?:TODO|TBD)(?![A-Za-z0-9_]))',
    ],
  );
  assert.deepEqual(
    auditPageQuality({
      path: '/good/',
      description: 'Verified Planet Zoo 2 guide (clean).',
      content: { html: '<main><h2>Overview</h2><p>Real facts.</p><table><tbody><tr><td>ok</td></tr></tbody></table></main>' },
    }),
    [],
  );
});

test('pruneCssBlock preserves last-rule cascade order and collectPureEngineResources never strips missing stylesheets', async () => {
  const css = '.a { color: red; }\n.b { color: blue; }\n.a { color: red; }';
  const pruned = pruneCssBlock(css, new Set(['a', 'b']));
  assert.ok(pruned.indexOf('.b') < pruned.indexOf('.a'), `Expected .a after .b to preserve cascade, got:\n${pruned}`);

  const layered = '@layer base { .a { color: red; } }\n@layer utilities { .b { color: blue; } }\n@layer base { .a { color: red; } }';
  const prunedLayers = pruneCssBlock(layered, new Set(['a', 'b']));
  assert.ok(prunedLayers.indexOf('@layer base') < prunedLayers.indexOf('@layer utilities'), `Expected @layer base to retain first-occurrence layer order, got:\n${prunedLayers}`);

  const fakeProject = {
    theme: { 'layout.html': '<html><body class="demo"></body></html>' },
    assets: [],
    pages: [{
      path: '/',
      content: {
        source_head: '<link rel="stylesheet" href="/_astro/missing.css"><style data-site-style="palette">:root{--brand:210 90% 50%;}</style>',
        html: '<main class="demo">Hi</main>',
      },
    }],
  };
  const resources = await collectPureEngineResources(fakeProject, path.join(projectRoot, '.nonexistent-dist-fixture'));
  assert.deepEqual(resources.strippedStylesheets, []);
  assert.ok(resources.missingAssets.includes('/_astro/missing.css'));
  assert.equal(resources.hoistSiteStyles, true);
  assert.ok(resources.styleCss.includes('--brand:210 90% 50%'));

  const simSame = computeThemeSimilarity({ 'layout.html': '<header class="a b c d"></header>', 'style.css': '.a{color:red}.b{color:blue}.c{margin:0}' }, { 'layout.html': '<header class="a b c d"></header>', 'style.css': '.a{color:red}.b{color:blue}.c{margin:0}' });
  const simDiff = computeThemeSimilarity({ 'layout.html': '<header class="nav-pill glass-shell"></header>', 'style.css': '.nav-pill{display:flex;--surface:1}' }, { 'layout.html': '<aside class="codex-rail ledger-frame"></aside>', 'style.css': '.codex-rail{display:grid;--ink:2}' });
  assert.equal(simSame, 1);
  assert.ok(simDiff < 0.5, `Expected distinct themes < 0.5 similarity, got ${simDiff}`);
});
