import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDocument, splitForExport } from '../export.mjs';
import { auditProject, loadProject } from '../lib/project.mjs';

const website = { '@type': 'WebSite', '@id': '#site' };
const faqPage = {
  '@type': 'FAQPage',
  mainEntity: [{ '@type': 'Question', name: 'How?', acceptedAnswer: { '@type': 'Answer', text: 'Click.' } }],
};
const home = { home_type: 'index', faq: [{ q: 'How?', a: 'Click.' }] };
const pages = ['Article', 'VideoGame', 'CollectionPage', 'ItemList', 'BreadcrumbList'].map((type) => ({
  '@type': type, '@id': '#' + type, isPartOf: { '@id': '#site' },
}));
const open = `<script nonce="abc" type='application/ld+json'>`;

function render(json, content) {
  const html = `<html><head>${open}${json}</script></head><body></body></html>`;
  return splitDocument(html, content).presentationHead;
}

function readSchema(value, content) {
  const head = render(JSON.stringify(value), content);
  assert.ok(head.startsWith(open) && head.endsWith('</script>'));
  return JSON.parse(head.slice(open.length, -'</script>'.length));
}

test('mixed graph keeps context, graph ID, node order and references', () => {
  const wrapper = { '@context': 'https://schema.org', '@id': '#graph' };
  const graph = { ...wrapper, '@graph': [website, ...pages, faqPage] };
  assert.deepEqual(readSchema(graph, home), { ...wrapper, '@graph': pages });
  assert.equal(render(JSON.stringify({ ...wrapper, '@graph': [website, faqPage] }), home), '');
});

test('top-level arrays retain page schemas, including nested graphs and multi-type nodes', () => {
  const article = { '@type': ['WebSite', 'Article'], about: website };
  const input = [website, ...pages, faqPage, article, { '@graph': [website, pages[0]] }];
  assert.deepEqual(readSchema(input, home), [
    ...pages, { ...article, '@type': ['Article'] }, { '@graph': [pages[0]] },
  ]);
  assert.equal(render(JSON.stringify([website, faqPage]), home), '');
});

test('non-home pages keep WebSite; FAQ requires matching engine questions and answers', () => {
  const input = [website, faqPage];
  assert.deepEqual(readSchema(input, { faq: home.faq }), [website]);
  assert.deepEqual(readSchema(input, { home_type: 'index' }), [faqPage]);
  for (const content of [{}, { faq: [] }, { faq: [{ q: 'How?', a: 'Different.' }] }]) {
    assert.deepEqual(readSchema(input, content), input);
  }
  assert.deepEqual(readSchema(faqPage), faqPage);
  const empty = { '@type': 'FAQPage', mainEntity: [] };
  assert.deepEqual(readSchema(empty, {}), empty);
  assert.equal(render(JSON.stringify(empty)), '');
});

test('unchanged and malformed scripts stay verbatim; filtered text cannot close the script', () => {
  for (const json of [' { "@type": "Article" } ', '{bad json']) {
    assert.equal(render(json, home), open + json + '</script>');
  }
  const head = render(String.raw`[{"@type":"WebSite"},{"@type":"Article","name":"\u003c/script>"}]`, home);
  assert.equal(head.match(/<\/script>/g).length, 1);
  assert.equal(JSON.parse(head.slice(open.length, -9))[0].name, '</script>');
});

test('one uncovered FAQ falls back atomically, including previously covered graph nodes', () => {
  const graph = { '@graph': [faqPage, { ...faqPage, mainEntity: [{ name: 'Extra?' }] }] };
  const script = open + JSON.stringify(graph) + '</script>';
  const html = `<html><head>${script}</head><body></body></html>`;
  const { source, content } = splitForExport(html, home);
  assert.deepEqual(content, { home_type: 'index' });
  assert.equal(source.presentationHead, script);
  assert.equal(home.faq.length, 1);
});

test('auditProject requires exact FAQ source head and matching replacement data', async (t) => {
  const project = await loadProject();
  const page = project.pages.find((entry) => entry.path === '/faq/');
  if (!page?.content.faq?.length && process.env.GITHUB_REPOSITORY !== 'HaydenGuo/GameWikeGefeiTemplate') {
    return t.skip('custom site without native FAQ fixture');
  }
  assert.ok(page?.content.faq?.length, 'built FAQ fixture must supply engine questions');
  const audit = (content) => auditProject({ ...project, pages: [{ ...page, content }] });
  await audit(page.content);
  const mismatch = { message: 'Presentation head differs from source /faq/' };
  await assert.rejects(audit({ ...page.content, source_head: page.content.source_head + ' ' }), mismatch);
  await assert.rejects(audit({ ...page.content, faq: [] }), mismatch);
});
