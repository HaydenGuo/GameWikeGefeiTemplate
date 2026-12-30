import { existsSync } from 'node:fs';
import { access, readdir, readFile, mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

let cachedEsbuildTransform = null;
function getEsbuildTransform() {
  if (cachedEsbuildTransform !== null) return cachedEsbuildTransform || null;
  try {
    const req = createRequire(import.meta.url);
    let esbuildMod = null;
    try {
      esbuildMod = req('esbuild');
    } catch {
      const tsxReq = createRequire(req.resolve('tsx'));
      esbuildMod = tsxReq('esbuild');
    }
    cachedEsbuildTransform = typeof esbuildMod?.transformSync === 'function' ? esbuildMod.transformSync : false;
  } catch {
    cachedEsbuildTransform = false;
  }
  return cachedEsbuildTransform || null;
}

export function minifyInlineScripts(html = '') {
  const transformSync = getEsbuildTransform();
  if (!transformSync || !html) return html;
  return String(html).replace(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs = '', body = '') => {
    if (/\bsrc\s*=/i.test(attrs) || /\bid\s*=\s*["']?gf-ab-patch\b/i.test(attrs)) return full;
    const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const scriptType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (scriptType && !['text/javascript', 'application/javascript', 'module'].includes(scriptType)) {
      return full;
    }
    const trimmed = body.trim();
    if (!trimmed) return full;
    try {
      const result = transformSync(trimmed, { minify: true, loader: 'js', target: 'es2020' });
      const minified = String(result?.code || '').trim().replace(/<\/script/gi, '<\\/script');
      if (!minified) return full;
      return `<script${attrs}>${minified}</script>`;
    } catch {
      return full;
    }
  });
}

export function buildFontHead(collectedFontLinks) {
  const rawFontLinks = [...collectedFontLinks];
  const existingPreconnects = new Set(
    rawFontLinks
      .filter((tag) => /\brel=["']preconnect["']/i.test(tag))
      .map((tag) => /\bhref=["']([^"']+)["']/i.exec(tag)?.[1]?.replace(/\/+$/, '').toLowerCase())
      .filter(Boolean),
  );
  const hasGoogleFonts = rawFontLinks.some((tag) => /fonts\.(?:googleapis|gstatic)\.com/i.test(tag));
  const preconnects = [];
  if (hasGoogleFonts) {
    if (!existingPreconnects.has('https://fonts.googleapis.com')) {
      preconnects.push('<link rel="preconnect" href="https://fonts.googleapis.com">');
    }
    if (!existingPreconnects.has('https://fonts.gstatic.com')) {
      preconnects.push('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
    }
  }
  return [...preconnects, ...rawFontLinks].join('');
}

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

export function extractMetaContent(htmlFragment = '', targetName = '') {
  const escaped = String(targetName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyRe = new RegExp(`(?:^|\\s)(?:name|property)\\s*=\\s*(["'])${escaped}\\1(?=\\s|\\/?>)`, 'i');
  const uncommented = String(htmlFragment).replace(/<!--[\s\S]*?-->/g, '');
  for (const tagMatch of uncommented.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    if (!keyRe.test(tag)) continue;
    const contentMatch = /(?:^|\s)content\s*=\s*(["'])([\s\S]*?)\1(?=\s|\/?>$)/i.exec(tag)
      || /(?:^|\s)content\s*=\s*(["'])([\s\S]*?)\1(?=\s|\/?)/i.exec(tag);
    if (contentMatch) return decodeText(contentMatch[2]);
  }
  return '';
}

export async function shouldEnableNativeRss(distDir, pages = []) {
  const hasPublishablePost = Array.isArray(pages) && pages.some((page) => page?.kind === 'post' && !page?.noindex);
  if (!hasPublishablePost) return false;
  try {
    await access(path.join(distDir, 'rss.xml'));
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

export async function resolveTemplateOrigin(rootDir) {
  try {
    const raw = JSON.parse(await readFile(path.join(rootDir, '.template-origin.json'), 'utf8'));
    const sourceTemplate = String(raw?.repo || raw?.source_template || raw?.repository || '').trim();
    const sourceCommit = String(raw?.commit_sha || raw?.source_commit || raw?.commit || '').trim();
    if (sourceTemplate || sourceCommit) {
      return {
        source_template: sourceTemplate || 'HaydenGuo/GameWikeGefeiTemplate',
        source_commit: sourceCommit || 'unknown',
      };
    }
  } catch { /* fall back to local .git HEAD when present */ }
  let commit = 'unknown';
  if (existsSync(path.join(rootDir, '.git'))) {
    try {
      commit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || 'unknown';
    } catch { /* non-git directory */ }
  }
  return {
    source_template: 'HaydenGuo/GameWikeGefeiTemplate',
    source_commit: commit,
  };
}

function extractFaqItems(value, out) {
  if (Array.isArray(value)) {
    for (const node of value) extractFaqItems(node, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const type = value['@type'];
  const types = Array.isArray(type) ? type : [type];
  if (types.includes('FAQPage') && Array.isArray(value.mainEntity)) {
    for (const q of value.mainEntity) {
      const question = typeof q?.name === 'string' ? q.name.trim() : '';
      const answer = typeof q?.acceptedAnswer?.text === 'string' ? q.acceptedAnswer.text.trim() : '';
      if (question && answer) out.push({ q: question, a: answer });
    }
  }
  if (Array.isArray(value['@graph'])) extractFaqItems(value['@graph'], out);
}

function extractAuthorName(author) {
  if (typeof author === 'string') return author.trim();
  if (Array.isArray(author)) {
    for (const item of author) {
      const found = extractAuthorName(item);
      if (found) return found;
    }
    return '';
  }
  if (author && typeof author === 'object' && typeof author.name === 'string') {
    return author.name.trim();
  }
  return '';
}

function extractArticleAuthor(value) {
  if (Array.isArray(value)) {
    for (const node of value) {
      const found = extractArticleAuthor(node);
      if (found) return found;
    }
    return '';
  }
  if (!value || typeof value !== 'object') return '';
  const types = [value['@type']].flat();
  if (types.includes('Article') || types.includes('BlogPosting')) {
    const found = extractAuthorName(value.author);
    if (found) return found;
  }
  if (Array.isArray(value['@graph'])) return extractArticleAuthor(value['@graph']);
  return '';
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
function filterSchema(value, content, options = {}) {
  if (Array.isArray(value)) {
    const kept = value.map((node) => filterSchema(node, content, options)).filter((node) => node !== undefined);
    if (kept.every((node, i) => node === value[i]) && kept.length === value.length) return value;
    return kept.length ? kept : undefined;
  }
  if (!value || typeof value !== 'object') return value;

  const graph = value['@graph'];
  const remaining = Array.isArray(graph) ? filterSchema(graph, content, options) : graph;
  const type = value['@type'];
  const types = Array.isArray(type) ? type : [type];
  let kept = types.filter((name) => {
    if (name === 'WebSite') return content !== undefined && content?.home_type !== 'index';
    if (name === 'FAQPage') return !faqCovered(value, content);
    return true;
  });
  const upgradedArticle = Boolean(options.isArticle && kept.includes('Article') && !kept.includes('BlogPosting'));
  if (upgradedArticle) {
    kept = [...kept, 'BlogPosting'];
  }
  if (!upgradedArticle && kept.length === types.length && remaining === graph) return value;

  const result = { ...value };
  if (remaining === undefined) delete result['@graph'];
  else result['@graph'] = remaining;
  if (upgradedArticle || kept.length !== types.length) {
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
  const uncommentedHead = head.replace(/<!--[\s\S]*?-->/g, '');
  const metadata = (name) => extractMetaContent(uncommentedHead, name);
  const title = decodeText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(uncommentedHead)?.[1]);
  // Preserve style nodes, stylesheet order, preload links, executable scripts,
  // and page-level structured data (CollectionPage, ItemList, BreadcrumbList,
  // Article, VideoGame, Organization, VideoObject). Strip only WebSite and
  // FAQPage JSON-LD that the engine emits natively from home_type / content.faq,
  // plus Google Fonts links that exportSite() hoists into layout.html <head>.
  const fontLinks = head.match(/<link\b[^>]*href=["']https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"']*["'][^>]*>/gi) || [];
  const isArticle = metadata('og:type') === 'article';
  const extractedFaq = [];
  let extractedAuthor = '';
  let retainedFaq = false;
  const presentationHead = head
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/(<script\b(?=[^>]*\stype\s*=\s*["']application\/ld\+json["'])[^>]*>)([\s\S]*?)(<\/script>)/gi, (full, open, json, close) => {
      let parsed;
      try { parsed = JSON.parse(json); } catch { return full; }
      extractFaqItems(parsed, extractedFaq);
      if (isArticle && !extractedAuthor) extractedAuthor = extractArticleAuthor(parsed);
      const filtered = filterSchema(parsed, content, { isArticle });
      if (content?.faq?.length && hasFaq(filtered)) retainedFaq = true;
      if (filtered === parsed) return full;
      if (filtered === undefined) return '';
      // Re-encoding must not turn escaped text into a literal closing script tag.
      return open + JSON.stringify(filtered).replaceAll('<', '\\u003c') + close;
    })
    .replace(/<link\b(?=[^>]*rel=["'](?:canonical|alternate|icon|apple-touch-icon|manifest)["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*href=["']https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"']*["'][^>]*>/gi, '');
  const documentTail = html.slice(body.index + body[0].length);
  const normalizeDate = (value = '') => (
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?/.exec(value.trim())?.[0] || ''
  );
  const published = normalizeDate(metadata('article:published_time'));
  const rawModified = normalizeDate(metadata('article:modified_time'));
  const modified = rawModified && rawModified !== published ? rawModified : '';
  return { retainedFaq, head, fontLinks, presentationHead, htmlAttributes, bodyAttributes: body[1], body: body[2], documentTail, title, description: metadata('description'), image: metadata('og:image'), article: isArticle, author: extractedAuthor, noindex: /\bnoindex\b/i.test(metadata('robots')), published, modified, faq: extractedFaq };
}

export function buildDefaultPageEnvelope(pages = [], fallbackPage = null) {
  const sourcePage = pages.find((page) => page.kind === 'post' && !page.noindex)
    || pages.find((page) => page.path !== '/' && !page.noindex)
    || fallbackPage
    || pages[0];
  if (!sourcePage?.content) return undefined;
  const cleanedHead = String(sourcePage.content.source_head || '')
    .replace(/<script\b(?=[^>]*\btype\s*=\s*["']application\/ld\+json["'])[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b(?=[^>]*\brel\s*=\s*["']preload["'])(?=[^>]*\bas\s*=\s*["']image["'])[^>]*>/gi, '');
  return {
    html_attributes: sourcePage.content.html_attributes || '',
    body_attributes: sourcePage.content.body_attributes || '',
    source_head: cleanedHead,
    document_tail: sourcePage.content.document_tail || '',
  };
}

export function buildSiteLanguages(pages = [], defaultLocale = 'en') {
  const baseCode = String(defaultLocale || 'en').trim().toLowerCase() || 'en';
  const prefixedCodes = [];
  const seenPrefixed = new Set();
  let hasRootUnprefixed = false;

  for (const page of pages) {
    const pagePath = String(page?.path || '');
    if (!pagePath || /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?landing(?:\/|$)/i.test(pagePath)) continue;
    const rawLang = /\blang\s*=\s*["']([^"']+)["']/i.exec(page?.content?.html_attributes || '')?.[1]?.trim().toLowerCase() || '';
    const segMatch = /^\/([a-z]{2,3}(?:-[a-z0-9]{2,4})?)(?:\/|$)/i.exec(pagePath);
    if (segMatch) {
      const seg = segMatch[1].toLowerCase();
      if (rawLang && (seg === rawLang || rawLang.startsWith(`${seg}-`))) {
        if (!seenPrefixed.has(seg)) {
          seenPrefixed.add(seg);
          prefixedCodes.push(seg);
        }
        continue;
      }
    }
    if (pagePath === '/' || !segMatch || !seenPrefixed.has(segMatch[1].toLowerCase())) {
      if (!rawLang || rawLang === baseCode || rawLang.startsWith(`${baseCode}-`)) {
        hasRootUnprefixed = true;
      }
    }
  }

  const otherLocales = prefixedCodes.filter((code) => code !== baseCode);
  const defaultUsesPrefix = seenPrefixed.has(baseCode) && !hasRootUnprefixed;
  if (otherLocales.length === 0 && !defaultUsesPrefix) return undefined;

  return [
    {
      code: baseCode,
      label: baseCode.toUpperCase(),
      ...(defaultUsesPrefix ? { path: `/${baseCode}` } : {}),
    },
    ...otherLocales.map((code) => ({
      code,
      label: code.toUpperCase(),
      path: `/${code}`,
    })),
  ];
}

export function buildSearchIndex(pages) {
  return pages
    .filter((page) => !page.noindex)
    .map((page) => {
      const rawHtml = String(page.content?.html || '');
      const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(rawHtml);
      const excerptSource = mainMatch ? mainMatch[1] : rawHtml;
      const plain = decodeText(
        excerptSource
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
          .replace(/<(?:nav|aside|footer)\b[^>]*>[\s\S]*?<\/(?:nav|aside|footer)>/gi, ' ')
          .replace(/<[^>]+>/g, ' '),
      ).replace(/\s+/g, ' ').trim();
      const locale = /\blang\s*=\s*["']([^"']+)["']/i.exec(page.content?.html_attributes || '')?.[1]?.trim() || '';
      return {
        url: page.path,
        title: page.title || page.path,
        description: page.description || '',
        kind: page.kind,
        ...(locale ? { locale } : {}),
        excerpt: plain.slice(0, 200),
      };
    });
}

export async function pruneUnreferencedAstroPngs(distDir = dist) {
  const astroDir = path.join(distDir, '_astro');
  let astroFiles = [];
  try {
    astroFiles = await readdir(astroDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return { removed: [] };
    throw error;
  }
  const pngEntries = astroFiles.filter((entry) => entry.isFile() && /\.png$/i.test(entry.name));
  if (!pngEntries.length) return { removed: [] };

  const allFiles = await walk(distDir);
  const referenced = new Set();
  const textExts = /\.(?:html|css|js|xml|json|txt)$/i;
  for (const rel of allFiles) {
    if (!textExts.test(rel)) continue;
    const text = await readFile(path.join(distDir, rel), 'utf8');
    for (const match of text.matchAll(/\/_astro\/[^"')\s<>\\]+\.png/gi)) {
      referenced.add(match[0]);
    }
  }

  const removed = [];
  for (const entry of pngEntries) {
    const assetPath = `/_astro/${entry.name}`;
    if (!referenced.has(assetPath)) {
      await unlink(path.join(astroDir, entry.name));
      removed.push(assetPath);
    }
  }
  return { removed };
}

export async function exportSite() {
  await pruneUnreferencedAstroPngs(dist);
  const files = await walk(dist);
  let faqItems = [];
  let homeFaqItems = [];
  let overviewFaqByPath = {};
  let llmsBrief = '';
  try {
    const defaultLocale = JSON.parse(await readFile(path.join(root, 'src/locales/en.json'), 'utf8'));
    faqItems = (defaultLocale.home?.faq?.items || []).map(({ question, answer }) => ({ q: question, a: answer }));
    homeFaqItems = (defaultLocale.home?.editorial?.faq || []).map(({ question, answer }) => ({ q: question, a: answer }));
    for (const [category, cfg] of Object.entries(defaultLocale.overview || {})) {
      const items = Array.isArray(cfg?.overviewFaq)
        ? cfg.overviewFaq.filter((item) => item?.question && item?.answer).map(({ question, answer }) => ({ q: question, a: answer }))
        : [];
      if (items.length) overviewFaqByPath[`/${category}/`] = items;
    }
    llmsBrief = String(defaultLocale.site?.llmsBrief || '').trim();
  } catch { /* Optional locale FAQ */ }
  const pages = [];
  const collectedFontLinks = new Set();
  let notFound;
  for (const name of files.filter((name) => name.endsWith('.html'))) {
    const htmlPath = path.join(dist, name);
    const rawHtml = await readFile(htmlPath, 'utf8');
    const html = minifyInlineScripts(rawHtml);
    if (html !== rawHtml) await writeFile(htmlPath, html, 'utf8');
    const pagePath = name === 'index.html' ? '/' : `/${name.replace(/index\.html$/, '')}`;
    let faq = pagePath === '/' ? homeFaqItems : pagePath === '/faq/' ? faqItems : (overviewFaqByPath[pagePath] ?? []);
    if (!faq.length) {
      const hoisted = splitDocument(html).faq;
      if (hoisted.length) faq = hoisted;
    }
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
        ...(source.author ? { author: source.author } : {}),
        ...(source.published ? { published: source.published } : {}),
        ...(source.modified && source.modified !== source.published ? { modified: source.modified } : {}),
      },
      source: { file: name, document_sha256: hash(html), body_sha256: hash(source.body), head_sha256: hash(source.presentationHead), tail_sha256: hash(source.documentTail) },
    };
    if (name === '404.html') { notFound = page; continue; }
    pages.push(page);
  }
  const home = pages.find((page) => page.path === '/');
  if (!home || !notFound) throw new Error('The source build needs homepage and 404');
  const indexHtml = await readFile(path.join(dist, 'index.html'), 'utf8');
  const siteName = extractMetaContent(indexHtml, 'og:site_name');
  const homeRobots = extractMetaContent(indexHtml, 'robots');
  const hasLargeImagePreview = /\bmax-image-preview\s*:\s*large\b/i.test(homeRobots);
  const originMeta = await resolveTemplateOrigin(root);
  const siteLocale = /lang="([^"]*)"/.exec(home.content.html_attributes)?.[1] || 'en';
  const siteLanguages = buildSiteLanguages(pages, siteLocale);
  const defaultPageEnvelope = buildDefaultPageEnvelope(pages, home);
  const enableRss = await shouldEnableNativeRss(dist, pages);
  const site = {
    name: siteName || home.title, locale: siteLocale,
    type: 'Game wiki and guides', brief: llmsBrief || home.description,
    settings: {
      trailing_slash: true,
      ...(enableRss ? { rss: true } : {}),
      ...(hasLargeImagePreview ? { head_html: '<meta name="robots" content="max-image-preview:large">' } : {}),
      ...(siteLanguages ? { languages: siteLanguages } : {}),
      data: {
        source_template: originMeta.source_template,
        source_commit: originMeta.source_commit,
        ...(defaultPageEnvelope ? { default_page_envelope: defaultPageEnvelope } : {}),
        migration_fallback: { html: notFound.content.html, html_attributes: notFound.content.html_attributes, body_attributes: notFound.content.body_attributes, source_head: notFound.content.source_head, document_tail: notFound.content.document_tail },
      },
    },
  };
  const field = (name) => `{{#if content.${name}}}{{{ content.${name} }}}{{else}}{{{ site.data.migration_fallback.${name} }}}{{/if}}`;
  const abHead = '{{#if content.ab_css}}<style data-gf-ab-css>{{{ content.ab_css }}}</style>{{/if}}';
  const abRunner = '<script data-gf-ab-runner>(function(){try{var el=document.getElementById(\'gf-ab-patch\');if(!el)return;var p=JSON.parse(el.textContent||\'{}\');if(p.text)for(var s in p.text){var n=document.querySelector(s);if(n)n.textContent=p.text[s];}if(p.html)for(var s in p.html){var n=document.querySelector(s);if(n)n.innerHTML=p.html[s];}if(p.attr)for(var s in p.attr){var n=document.querySelector(s);if(n)for(var k in p.attr[s])n.setAttribute(k,p.attr[s][k]);}if(Array.isArray(p.hide))p.hide.forEach(function(s){document.querySelectorAll(s).forEach(function(n){n.hidden=true;});});if(p.addClass)for(var s in p.addClass){document.querySelectorAll(s).forEach(function(n){String(p.addClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.add(c);});});}if(p.removeClass)for(var s in p.removeClass){document.querySelectorAll(s).forEach(function(n){String(p.removeClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.remove(c);});});}}catch(_){}})();</script>';
  const abBody = `{{#if content.ab_patch}}<script type="application/json" id="gf-ab-patch">{{{ content.ab_patch }}}</script>${abRunner}{{/if}}`;
  const fontHead = buildFontHead(collectedFontLinks);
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
  let customScriptJs = '';
  for (const candidate of [path.join(root, 'theme/script.js'), path.join(root, 'gefeisites/theme/script.js')]) {
    try {
      customScriptJs = await readFile(candidate, 'utf8');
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
    ...(customScriptJs.trim() ? { 'script.js': customScriptJs } : {}),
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
