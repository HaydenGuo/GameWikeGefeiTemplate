import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { loadProject, auditProject, renderPage } from '../lib/project.mjs';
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
});
