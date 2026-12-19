import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'gefeisites/export');
const dist = path.join(root, 'dist');
const hash = (text) => createHash('sha256').update(text).digest('hex');

async function walk(directory, prefix = '') {
  const results = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) results.push(...await walk(path.join(directory, entry.name), `${name}/`));
    else results.push(name);
  }
  return results.sort();
}

export function decodeText(value = '') {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#39|#\d+|#x[0-9a-f]+);/gi, (entity) => {
    const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" };
    if (named[entity]) return named[entity];
    return String.fromCodePoint(entity.startsWith('&#x') ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10));
  });
}

function faqCovered(node, content) {
  const questions = node.mainEntity;
  if (!Array.isArray(questions)) return false;
  // Legacy splitDocument(html) also removed an empty FAQ placeholder.
  if (!questions.length) return content === undefined || Boolean(content?.faq?.length);
  return Array.isArray(content?.faq) && questions.every((question) =>
    content.faq.some((item) => item?.q && item.a && item.q === question?.name && item.a === question?.acceptedAnswer?.text));
}

// Only visit document/graph nodes, never embedded entities or @id references.
function filterSchema(value, content) {
  if (Array.isArray(value)) {
    const kept = value.map((node) => filterSchema(node, content)).filter((node) => node !== undefined);
    if (kept.every((node, i) => node === value[i]) && kept.length === value.length) return value;
    return kept.length ? kept : undefined;
  }
  if (!value || typeof value !== 'object') return value;

  const graph = value['@graph'];
  const remaining = Array.isArray(graph) ? filterSchema(graph, content) : graph;
  const type = value['@type'];
  const types = Array.isArray(type) ? type : [type];
  const kept = types.filter((name) => {
    if (name === 'WebSite') return content !== undefined && content?.home_type !== 'index';
    if (name === 'FAQPage') return !faqCovered(value, content);
    return true;
  });
  if (kept.length === types.length && remaining === graph) return value;

  const result = { ...value };
  if (remaining === undefined) delete result['@graph'];
  else result['@graph'] = remaining;
  if (kept.length !== types.length) {
    if (kept.length) result['@type'] = kept;
    else if (remaining?.length) delete result['@type'];
    else return undefined;
  }
  if (remaining === undefined && Object.keys(result).every((key) => ['@context', '@id'].includes(key))) return undefined;
  return result;
}

function hasFaq(node) {
  if (Array.isArray(node)) return node.some(hasFaq);
  if (!node || typeof node !== 'object') return false;
  return [node['@type']].flat().includes('FAQPage') || hasFaq(node['@graph']);
}

// If even one FAQ is unmatched, preserve ALL source FAQs and disable native
// emission for this page. Otherwise mixed scripts could lose or repeat answers.
export function splitForExport(html, content) {
  const source = splitDocument(html, content);
  if (!source.retainedFaq) return { source, content };
  const fallback = { ...content };
  delete fallback.faq;
  return { source: splitDocument(html, fallback), content: fallback };
}

// Pass the exact engine fields for this page. Legacy callers assume a home page.
export function splitDocument(html, content) {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1];
  const body = /<body([^>]*)>([\s\S]*?)<\/body>/i.exec(html);
  const htmlAttributes = /<html([^>]*)>/i.exec(html)?.[1];
  if (head === undefined || !body || htmlAttributes === undefined) throw new Error('Source document needs html, head and body');
  const metadata = (name) => decodeText(new RegExp(`<meta\\s+(?:name|property)=["']${name}["']\\s+content=["']([^"']*)["']`, 'i').exec(head)?.[1] || '');
  const title = decodeText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]);
  // Preserve style nodes, stylesheet order, preload links, executable scripts,
  // and page-level structured data (CollectionPage, ItemList, BreadcrumbList,
  // Article, VideoGame, Organization, VideoObject). Strip only WebSite and
  // FAQPage JSON-LD that the engine emits natively from home_type / content.faq,
  // plus Google Fonts links that exportSite() hoists into layout.html <head>.
  const fontLinks = head.match(/<link\b[^>]*href=["']https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"']*["'][^>]*>/gi) || [];
  let retainedFaq = false;
  const presentationHead = head
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/(<script\b(?=[^>]*\stype\s*=\s*["']application\/ld\+json["'])[^>]*>)([\s\S]*?)(<\/script>)/gi, (full, open, json, close) => {
      let parsed;
      try { parsed = JSON.parse(json); } catch { return full; }
      const filtered = filterSchema(parsed, content);
      if (content?.faq?.length && hasFaq(filtered)) retainedFaq = true;
      if (filtered === parsed) return full;
      if (filtered === undefined) return '';
      // Re-encoding must not turn escaped text into a literal closing script tag.
      return open + JSON.stringify(filtered).replaceAll('<', '\\u003c') + close;
    })
    .replace(/<link\b(?=[^>]*rel=["'](?:canonical|alternate|icon|apple-touch-icon|manifest)["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*href=["']https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"']*["'][^>]*>/gi, '');
  const documentTail = html.slice(body.index + body[0].length);
  const normalizeDate = (value = '') => (/^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0] || '');
  const published = normalizeDate(metadata('article:published_time'));
  const modified = normalizeDate(metadata('article:modified_time'));
  return { retainedFaq, head, fontLinks, presentationHead, htmlAttributes, bodyAttributes: body[1], body: body[2], documentTail, title, description: metadata('description'), image: metadata('og:image'), article: metadata('og:type') === 'article', noindex: metadata('robots').includes('noindex'), published, modified };
}

export function buildSearchIndex(pages) {
  return pages
    .filter((page) => !page.noindex)
    .map((page) => {
      const plain = decodeText(
        String(page.content?.html || '')
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' '),
      ).replace(/\s+/g, ' ').trim();
      return {
        url: page.path,
        title: page.title || page.path,
        description: page.description || '',
        kind: page.kind,
        excerpt: plain.slice(0, 200),
      };
    });
}

export async function exportSite() {
  const files = await walk(dist);
  let faqItems = [];
  let homeFaqItems = [];
  let llmsBrief = '';
  try {
    const defaultLocale = JSON.parse(await readFile(path.join(root, 'src/locales/en.json'), 'utf8'));
    faqItems = (defaultLocale.home?.faq?.items || []).map(({ question, answer }) => ({ q: question, a: answer }));
    homeFaqItems = (defaultLocale.home?.editorial?.faq || []).map(({ question, answer }) => ({ q: question, a: answer }));
    llmsBrief = String(defaultLocale.site?.llmsBrief || '').trim();
  } catch { /* Optional locale FAQ */ }
  const pages = [];
  const collectedFontLinks = new Set();
  let notFound;
  for (const name of files.filter((name) => name.endsWith('.html'))) {
    const html = await readFile(path.join(dist, name), 'utf8');
    const pagePath = name === 'index.html' ? '/' : `/${name.replace(/index\.html$/, '')}`;
    const faq = pagePath === '/' ? homeFaqItems : pagePath === '/faq/' ? faqItems : [];
    const candidateContent = {
      ...(faq.length ? { faq } : {}),
      ...(pagePath === '/' ? { home_type: 'index' } : {}),
    };
    const { source, content: engineContent } = splitForExport(html, candidateContent);
    for (const tag of source.fontLinks) collectedFontLinks.add(tag);
    let image = source.image;
    try {
      const pathname = new URL(image).pathname;
      if (files.includes(pathname.slice(1))) image = pathname;
    } catch { /* Relative source image paths already use the target site. */ }
    const page = {
      path: pagePath,
      kind: /^(?:privacy(?:-policy)?|terms(?:-of-service)?|copyright|refund(?:-policy)?)\/index\.html$/.test(name) ? 'legal' : source.article ? 'post' : 'page', template: 'page.html', title: source.title,
      description: source.description, noindex: source.noindex,
      content: {
        html: source.body,
        source_head: source.presentationHead,
        document_tail: source.documentTail,
        html_attributes: source.htmlAttributes,
        body_attributes: source.bodyAttributes,
        image,
        ...engineContent,
        ...(source.published ? { published: source.published } : {}),
        ...(source.modified ? { modified: source.modified } : {}),
      },
      source: { file: name, document_sha256: hash(html), body_sha256: hash(source.body), head_sha256: hash(source.presentationHead), tail_sha256: hash(source.documentTail) },
    };
    if (name === '404.html') { notFound = page; continue; }
    pages.push(page);
  }
  const home = pages.find((page) => page.path === '/');
  if (!home || !notFound) throw new Error('The source build needs homepage and 404');
  const siteName = /<meta property="og:site_name" content="([^"]*)"/i.exec(await readFile(path.join(dist, 'index.html'), 'utf8'))?.[1];
  const site = {
    name: decodeText(siteName) || home.title, locale: /lang="([^"]*)"/.exec(home.content.html_attributes)?.[1] || 'en',
    type: 'Game wiki and guides', brief: llmsBrief || home.description,
    settings: { trailing_slash: true, data: {
      source_template: 'HaydenGuo/GameWikiSoleTemplate', source_commit: '87b18c91c3ae5948f24e787890976cf69c45cd4d',
      migration_fallback: { html: notFound.content.html, html_attributes: notFound.content.html_attributes, body_attributes: notFound.content.body_attributes, source_head: notFound.content.source_head, document_tail: notFound.content.document_tail },
    } },
  };
  const field = (name) => `{{#if content.${name}}}{{{ content.${name} }}}{{else}}{{{ site.data.migration_fallback.${name} }}}{{/if}}`;
  const abHead = '{{#if content.ab_css}}<style data-gf-ab-css>{{{ content.ab_css }}}</style>{{/if}}';
  const abRunner = '<script data-gf-ab-runner>(function(){try{var el=document.getElementById(\'gf-ab-patch\');if(!el)return;var p=JSON.parse(el.textContent||\'{}\');if(p.text)for(var s in p.text){var n=document.querySelector(s);if(n)n.textContent=p.text[s];}if(p.html)for(var s in p.html){var n=document.querySelector(s);if(n)n.innerHTML=p.html[s];}if(p.attr)for(var s in p.attr){var n=document.querySelector(s);if(n)for(var k in p.attr[s])n.setAttribute(k,p.attr[s][k]);}if(Array.isArray(p.hide))p.hide.forEach(function(s){document.querySelectorAll(s).forEach(function(n){n.hidden=true;});});if(p.addClass)for(var s in p.addClass){document.querySelectorAll(s).forEach(function(n){String(p.addClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.add(c);});});}if(p.removeClass)for(var s in p.removeClass){document.querySelectorAll(s).forEach(function(n){String(p.removeClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.remove(c);});});}}catch(_){}})();</script>';
  const abBody = `{{#if content.ab_patch}}<script type="application/json" id="gf-ab-patch">{{{ content.ab_patch }}}</script>${abRunner}{{/if}}`;
  const fontHead = [...collectedFontLinks].join('');
  const layout = `<!DOCTYPE html>\n<html${field('html_attributes')}>\n<head>{{@head}}${fontHead}${field('source_head')}${abHead}</head>\n<body${field('body_attributes')}>{{@content}}${abBody}{{@body_end}}</body>${field('document_tail')}`;
  let customStyleCss = '';
  for (const candidate of [path.join(root, 'theme/style.css'), path.join(root, 'gefeisites/theme/style.css')]) {
    try {
      customStyleCss = await readFile(candidate, 'utf8');
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const theme = {
    'layout.html': layout,
    'page.html': '{{{ content.html }}}',
    '404.html': '{{{ site.data.migration_fallback.html }}}',
    ...(customStyleCss.trim() ? { 'style.css': customStyleCss } : {}),
  };
  const reserved = new Set(['robots.txt', 'rss.xml', 'llms.txt', 'ads.txt', '_headers', 'sitemap-index.xml', 'sitemap-0.xml']);
  const assetPaths = files.filter((name) => !name.endsWith('.html') && !reserved.has(name)).map((name) => `/${name}`);
  const searchIndex = buildSearchIndex(pages);
  await mkdir(path.join(output, 'theme'), { recursive: true });
  for (const [name, content] of Object.entries(theme)) await writeFile(path.join(output, 'theme', name), content);
  const documents = { 'site.json': site, 'pages.json': pages, '404.json': notFound, 'asset-paths.json': assetPaths, 'search-index.json': searchIndex };
  for (const [name, value] of Object.entries(documents)) await writeFile(path.join(output, name), JSON.stringify(value, null, 2) + '\n');
  console.log(JSON.stringify({ pages: pages.length, staticAssets: assetPaths.length, searchEntries: searchIndex.length, output: 'gefeisites/export', sourceBodyPreserved: true }, null, 2));
  return { pages, site, assetPaths, searchIndex };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) exportSite().catch((error) => { console.error(error.message); process.exitCode = 1; });
