import path from 'node:path';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { collectPureEngineResources, projectRoot, sha256 } from './project.mjs';

function substitute(value, mapping) {
  if (typeof value === 'string') {
    let result = value;
    const entries = Object.entries(mapping).sort((a, b) => b[0].length - a[0].length);
    for (const [from, to] of entries) result = result.replaceAll(from, to);
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, mapping));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, mapping)]));
  return value;
}

async function readOptional(client, tool, args) {
  try { return await client.call(tool, args); } catch (error) {
    if (error.code === 'not_found') return null;
    throw error;
  }
}

function normalizePagePath(value = '') {
  const raw = String(value || '').trim();
  if (!raw || raw === '/') return '/';
  return raw.replace(/\/+$/, '');
}

const COMPILER_OPTIONAL_CONTENT_KEYS = ['faq', 'home_type'];

function matchesPage(current, desired) {
  return current && Object.entries(desired).every(([key, value]) => {
    if (key === 'content') {
      const fieldsMatch = Object.entries(value).every(([field, expected]) => isDeepStrictEqual(current.content?.[field], expected));
      if (!fieldsMatch) return false;
      return COMPILER_OPTIONAL_CONTENT_KEYS.every((optKey) =>
        Object.prototype.hasOwnProperty.call(value, optKey) || current.content?.[optKey] === undefined,
      );
    }
    if (key === 'path') {
      return normalizePagePath(current.path) === normalizePagePath(value);
    }
    return isDeepStrictEqual(current[key], value);
  });
}

async function mapPool(items, concurrency, worker) {
  if (!items.length) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array(items.length);
  let next = 0;
  let firstError = null;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (!firstError) {
      const index = next++;
      if (index >= items.length) break;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        firstError ||= error;
        break;
      }
    }
  }));
  if (firstError) throw firstError;
  return results;
}

function selectPages(pages, paths) {
  if (!paths || !paths.length) return pages;
  const byPath = new Map(pages.map((page) => [page.path, page]));
  const selected = [];
  const seen = new Set();
  const missing = [];
  for (const raw of paths) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const page = byPath.get(normalized) || (!normalized.endsWith('/') ? byPath.get(`${normalized}/`) : undefined);
    if (!page) {
      missing.push(normalized);
    } else if (!seen.has(page.path)) {
      seen.add(page.path);
      selected.push(page);
    }
  }
  if (missing.length) throw new Error(`Unknown page path(s): ${missing.join(', ')}`);
  return selected;
}

function stripStylesheets(htmlHead = '', hrefs = []) {
  let result = String(htmlHead);
  for (const href of hrefs) {
    const escaped = href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(`<link\\b[^>]*href=["']${escaped}["'][^>]*>`, 'gi'), '');
  }
  return result;
}

function stripHoistedSiteStyles(htmlHead = '', hoist = false) {
  if (!hoist) return String(htmlHead);
  return String(htmlHead).replace(/<style\b[^>]*\bdata-site-style=["'](?:design|palette|modules)["'][^>]*>[\s\S]*?<\/style>/gi, '');
}

function stripHoistedSiteScripts(html = '', pureResources = null) {
  let result = String(html);
  if (pureResources?.hoistSiteScripts) {
    result = result.replace(
      /<script\b(?![^>]*\bsrc\s*=)[^>]*\bdata-site-script\s*=\s*["'][a-z0-9_-]+["'][^>]*>[\s\S]*?<\/script>/gi,
      '',
    );
  }
  for (const href of pureResources?.strippedScripts || []) {
    const escaped = href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(`<script\\b[^>]*src=["']${escaped}["'][^>]*><\\/script>`, 'gi'), '');
  }
  return result;
}

function ensurePureEngineHtmlAttr(attrs = '') {
  const raw = String(attrs || '');
  if (/\bdata-pure-engine\b/i.test(raw)) return raw;
  return `${raw} data-pure-engine="1"`;
}

function mergeHeadHtml(existingHead = '', templateHead = '') {
  const current = String(existingHead || '').trim();
  const desired = String(templateHead || '').trim();
  if (!desired) return existingHead;
  if (!current) return desired;
  if (current.includes(desired)) return existingHead;
  if (/max-image-preview\s*:\s*large/i.test(desired) && /max-image-preview\s*:\s*large/i.test(current)) {
    return existingHead;
  }
  return `${current}\n${desired}`;
}

function mergeLanguages(remoteLanguages, desiredLanguages) {
  if (!Array.isArray(desiredLanguages)) return desiredLanguages;
  if (!Array.isArray(remoteLanguages) || !remoteLanguages.length) return desiredLanguages;
  const remoteByCode = new Map(
    remoteLanguages
      .filter((item) => item && typeof item.code === 'string')
      .map((item) => [item.code.toLowerCase(), item]),
  );
  return desiredLanguages.map((lang) => {
    const prev = remoteByCode.get(String(lang?.code || '').toLowerCase());
    if (!prev || !prev.host) return lang;
    return { ...lang, host: prev.host };
  });
}

function inlinePureEngineScripts(html = '', inlinedScripts = {}) {
  let result = String(html);
  for (const [href, code] of Object.entries(inlinedScripts)) {
    const escaped = href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tag = href.startsWith('/scripts/')
      ? `<script data-gf-deferred-script>\n${code}\n</script>`
      : `<script type="module">\n${code}\n</script>`;
    result = result.replace(
      new RegExp(`<script\\b[^>]*src=["']${escaped}["'][^>]*><\\/script>`, 'gi'),
      () => tag,
    );
  }
  return result;
}

function transformPureEngineEnvelope(envelope, pureResources) {
  if (!envelope || typeof envelope !== 'object') return envelope;
  return {
    ...envelope,
    ...(envelope.html_attributes !== undefined ? { html_attributes: ensurePureEngineHtmlAttr(envelope.html_attributes) } : {}),
    ...(envelope.source_head !== undefined
      ? {
        source_head: inlinePureEngineScripts(
          stripHoistedSiteScripts(
            stripHoistedSiteStyles(
              stripStylesheets(envelope.source_head, pureResources?.strippedStylesheets),
              pureResources?.hoistSiteStyles,
            ),
            pureResources,
          ),
          pureResources?.inlinedScripts,
        ),
      }
      : {}),
    ...(envelope.html !== undefined
      ? { html: inlinePureEngineScripts(stripHoistedSiteScripts(envelope.html, pureResources), pureResources?.inlinedScripts) }
      : {}),
    ...(envelope.document_tail !== undefined
      ? { document_tail: inlinePureEngineScripts(stripHoistedSiteScripts(envelope.document_tail, pureResources), pureResources?.inlinedScripts) }
      : {}),
  };
}

const CHUNK_LOADER_SCRIPT = `<script>(function(){var el=document.querySelector('[data-gf-chunks]');if(!el)return;var m=location.pathname.match(/^(\\/_preview\\/[^/]+)/);var pfx=m?m[1]:'';var urls=el.getAttribute('data-gf-chunks').split(',').filter(Boolean).map(function(u){return pfx+u;});Promise.all(urls.map(function(u){return fetch(u).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});})).then(function(parts){var h=parts.map(function(p){return p.html||'';}).join('');if(pfx)h=h.replace(/([\"'])(\\/_a\\/)/g,'$1'+pfx+'$2');el.outerHTML=h;(window.__gfRunAfterChunks||[]).forEach(function(fn){try{fn();}catch(e){console.error(e);}});}).catch(function(e){console.error(e);el.textContent='Failed to load page sections.';});})();</script>`;
const MAX_D1_CONTENT_BYTES = 460_000;

function sliceUtf8Chunks(str, maxBytes = 160_000) {
  const chunks = [];
  let start = 0;
  while (start < str.length) {
    let end = Math.min(str.length, start + maxBytes);
    while (end > start && Buffer.byteLength(str.slice(start, end), 'utf8') > maxBytes) {
      end -= Math.max(1, Math.floor((end - start) * 0.1));
    }
    chunks.push(str.slice(start, end));
    start = end;
  }
  return chunks;
}

export function findChunkBoundaries(html = '', keepBudget = 240_000) {
  const mainMatch = /<main\b[^>]*>/i.exec(html);
  const searchFrom = mainMatch ? mainMatch.index + mainMatch[0].length : 0;
  let extractStart = -1;
  const targetOffset = Math.min(html.length, searchFrom + Math.min(keepBudget, Math.floor(html.length * 0.25)));
  // Pick the nearest closing block tag at or after targetOffset after keeping an initial readable slice.
  for (const tag of ['</section>', '</details>', '</article>', '</div>', '</p>']) {
    const idx = html.indexOf(tag, targetOffset);
    if (idx >= searchFrom) {
      const candidateEnd = idx + tag.length;
      if (extractStart < 0 || candidateEnd < extractStart) {
        extractStart = candidateEnd;
      }
    }
  }
  if (extractStart < 0) return null;

  let extractEnd = html.length;
  const tailMarkers = ['<script data-gf-deferred-script>', '</main>', '<footer'];
  for (const marker of tailMarkers) {
    const idx = html.indexOf(marker, extractStart);
    if (idx > extractStart && idx < extractEnd) {
      extractEnd = idx;
    }
  }
  if (extractEnd - extractStart < 20_000) return null;
  return { extractStart, extractEnd };
}

function findExplicitOffloadBoundaries(html = '') {
  const openMatch = /<(div|section|aside)\b[^>]*\bdata-gf-offload\b[^>]*>/i.exec(html);
  if (!openMatch) return null;
  const tag = openMatch[1].toLowerCase();
  const tagRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = openMatch.index + openMatch[0].length;
  let depth = 1;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    if (match[1] === '/') {
      depth--;
      if (depth === 0) {
        return { extractStart: openMatch.index, extractEnd: match.index + match[0].length };
      }
    } else if (!match[0].endsWith('/>')) {
      depth++;
    }
  }
  return null;
}

export async function offloadOversizedHtml(pagePath, pageData, client, site, chunkedCollector = null, { allowChunking = false } = {}) {
  const html = pageData.content?.html;
  const initialBytes = html ? Buffer.byteLength(JSON.stringify(pageData.content), 'utf8') : 0;
  if (!html || initialBytes <= MAX_D1_CONTENT_BYTES) {
    return pageData;
  }
  const explicitBounds = findExplicitOffloadBoundaries(html);
  const hasExplicitOffload = Boolean(explicitBounds) || /\bdata-gf-offload\b/i.test(html);
  if (pageData.noindex === false && !allowChunking && !hasExplicitOffload) {
    throw new Error(
      `Refusing to silently offload indexable page ${pagePath} (${initialBytes} bytes > ${MAX_D1_CONTENT_BYTES} D1 limit) to /_d/page-chunks/*: deduplicate scripts/layout, mark non-core appendix with data-gf-offload, or pass --allow-chunking`,
    );
  }
  const pageId = sha256(normalizePagePath(pagePath)).slice(0, 12);
  let chosen = null;
  const candidateBounds = [
    ...(explicitBounds ? [explicitBounds] : []),
    ...[240_000, 120_000, 48_000, 8_000].map((budget) => findChunkBoundaries(html, budget)),
  ];
  for (const bounds of candidateBounds) {
    if (!bounds) continue;
    const { extractStart, extractEnd } = bounds;
    const extracted = html.slice(extractStart, extractEnd);
    const slices = sliceUtf8Chunks(extracted, 160_000);
    const items = slices.map((slice, idx) => {
      const sliceId = sha256(slice).slice(0, 12);
      const key = `c-${pageId}-${sliceId}-${idx + 1}`;
      return { key, slice };
    });
    const chunkUrls = items.map((item) => `/_d/page-chunks/${item.key}`);
    let nextHtml = html.slice(0, extractStart)
      + `<div data-gf-chunks="${chunkUrls.join(',')}" class="my-6 rounded-xl border border-border bg-muted/20 p-4 text-sm text-muted-foreground">Loading remaining page sections…</div>`
      + html.slice(extractEnd);
    nextHtml = nextHtml.replace(
      /<script data-gf-deferred-script>([\s\S]*?)<\/script>/g,
      (_, code) => `<script>window.__gfRunAfterChunks=window.__gfRunAfterChunks||[];window.__gfRunAfterChunks.push(function(){${code}});</script>`,
    );
    nextHtml += CHUNK_LOADER_SCRIPT;
    const nextContent = {
      ...pageData.content,
      html: nextHtml,
    };
    const nextBytes = Buffer.byteLength(JSON.stringify(nextContent), 'utf8');
    if (nextBytes <= MAX_D1_CONTENT_BYTES) {
      chosen = { items, nextContent, nextBytes };
      break;
    }
  }
  if (!chosen) {
    throw new Error(`Oversized page ${pagePath} (${initialBytes} bytes > ${MAX_D1_CONTENT_BYTES} D1 limit) could not be chunked below the row budget`);
  }
  for (const item of chosen.items) {
    await client.call('data_put', {
      site,
      collection: 'page-chunks',
      items: [{ key: item.key, value: { html: item.slice } }],
    });
  }
  if (Array.isArray(chunkedCollector)) {
    chunkedCollector.push({ path: pagePath, chunks: chosen.items.length, bytesBefore: initialBytes, bytesAfter: chosen.nextBytes });
  }
  return {
    ...pageData,
    content: chosen.nextContent,
  };
}

export function computePageSyncHash(page, { pureEngine = false, pureResources = null, effectiveAssets = [] } = {}) {
  const docSha = page.source?.document_sha256;
  if (!docSha) return null;
  const serialized = JSON.stringify(page.content || {});
  const metaSerialized = JSON.stringify({
    kind: page.kind || '',
    template: page.template || '',
    title: page.title || '',
    description: page.description || '',
    noindex: Boolean(page.noindex),
  });
  const parts = [docSha, `content:${sha256(serialized)}`, `meta:${sha256(metaSerialized)}`];
  for (const asset of effectiveAssets) {
    if (asset?.path && serialized.includes(asset.path)) {
      parts.push(`asset:${asset.path}:${asset.sha256}`);
    }
  }
  if (pureEngine && pureResources) {
    parts.push('pure:v2');
    if (pureResources.hoistSiteStyles) parts.push('hoist:1');
    if (pureResources.hoistSiteScripts) parts.push('hoistJs:1');
    if (pureResources.scriptJs) parts.push(`scriptJs:${sha256(pureResources.scriptJs)}`);
    for (const href of pureResources.strippedStylesheets || []) {
      if (serialized.includes(href)) parts.push(`css:${href}`);
    }
    for (const href of pureResources.strippedScripts || []) {
      if (serialized.includes(href)) parts.push(`extJs:${href}`);
    }
    for (const [href, code] of Object.entries(pureResources.inlinedScripts || {})) {
      if (serialized.includes(href)) parts.push(`js:${href}:${sha256(code)}`);
    }
  }
  return sha256(parts.join('|'));
}

const SEARCH_DATA_MAX_BYTES = 256_000;
const SEARCH_DATA_SOFT_BYTES = 250_000;
const SEARCH_DATA_TARGET_BYTES = 245_000;

function measureJsonBytes(value) {
  const serialized = JSON.stringify(value);
  return Math.max(serialized.length, Buffer.byteLength(serialized, 'utf8'));
}

export function fitSearchIndexPayload(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (measureJsonBytes(list) <= SEARCH_DATA_SOFT_BYTES) return list;
  for (const maxExcerpt of [140, 100, 64, 32, 16, 8, 0]) {
    const trimmed = list.map((item) => {
      if (!item || typeof item !== 'object') return item;
      if (maxExcerpt === 0) return { ...item, excerpt: '' };
      return typeof item.excerpt === 'string' && item.excerpt.length > maxExcerpt
        ? { ...item, excerpt: item.excerpt.slice(0, maxExcerpt).trimEnd() }
        : item;
    });
    if (measureJsonBytes(trimmed) <= SEARCH_DATA_TARGET_BYTES) return trimmed;
  }
  const stripped = list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const { excerpt, ...rest } = item;
    return rest;
  });
  const strippedBytes = measureJsonBytes(stripped);
  if (strippedBytes <= SEARCH_DATA_TARGET_BYTES || strippedBytes <= SEARCH_DATA_MAX_BYTES) return stripped;
  throw new Error(
    `Search index payload (${strippedBytes} bytes) exceeds GeFeiSites DATA_MAX_BYTES (${SEARCH_DATA_MAX_BYTES}) even with 0-char excerpts`,
  );
}

function filterSearchEntries(entries = [], { pageStatuses = {}, excludePaths = [], allowDraftOnly = false } = {}) {
  const excluded = new Set((excludePaths || []).map((p) => normalizePagePath(p)));
  const statusValues = Object.values(pageStatuses || {}).filter(Boolean);
  const hasLivePages = !allowDraftOnly || statusValues.some((st) => st !== 'draft' && st !== 'off');
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    const rawUrl = String(entry?.url || '');
    const normUrl = normalizePagePath(rawUrl);
    if (excluded.has(normUrl)) return false;
    const st = pageStatuses[rawUrl] ?? pageStatuses[normUrl] ?? pageStatuses[`${normUrl}/`];
    if (st === 'off') return false;
    if (st === 'draft' && hasLivePages) return false;
    return true;
  });
}

export async function syncSearchIndex(project, client, siteId, {
  stateDirectory = path.join(projectRoot, '.gefei/state'),
  excludePaths = [],
  pageStatuses,
  allowDraftOnly = false,
  stateRef = null,
  saveStateFn = null,
} = {}) {
  if (!Array.isArray(project?.searchIndex)) {
    return { uploaded: false, count: 0, bytes: 2 };
  }
  let resolvedSiteId = siteId;
  if (!String(resolvedSiteId || '').startsWith('s_')) {
    const current = await client.call('get_site', { site: resolvedSiteId });
    resolvedSiteId = (current?.site || current)?.id || resolvedSiteId;
  }
  const identity = sha256(`${client.endpoint.origin}${client.endpoint.pathname}/${resolvedSiteId}`);
  const stateFile = path.join(stateDirectory, `${identity}.json`);
  let state = stateRef;
  if (!state) {
    state = { assets: {}, theme: {}, pages: {}, pageHashes: {}, pageStatuses: {} };
    try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  state.pageStatuses ||= {};
  const mergedStatuses = { ...state.pageStatuses, ...pageStatuses };
  const filtered = filterSearchEntries(project.searchIndex, {
    pageStatuses: mergedStatuses,
    excludePaths,
    allowDraftOnly,
  });
  const payload = fitSearchIndexPayload(filtered);
  const bytes = measureJsonBytes(payload);
  if (payload.length === 0 && !state.searchIndexSha256) {
    return { uploaded: false, count: 0, bytes };
  }
  const searchSha = sha256(JSON.stringify(payload));
  if (state.searchIndexSha256 === searchSha) {
    return { uploaded: false, count: payload.length, bytes, sha256: searchSha };
  }
  await client.call('data_put', {
    site: resolvedSiteId,
    collection: 'search',
    items: [{ key: 'index', value: payload }],
  });
  state.searchIndexSha256 = searchSha;
  if (typeof saveStateFn === 'function') {
    await saveStateFn();
  } else {
    await mkdir(stateDirectory, { recursive: true });
    const temporary = `${stateFile}.tmp`;
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n');
    await rename(temporary, stateFile);
  }
  return { uploaded: true, count: payload.length, bytes, sha256: searchSha };
}

export async function importProject(project, client, site, {
  write = false,
  status,
  defaultStatus = 'draft',
  concurrency = 6,
  paths,
  fast = false,
  pureEngine = false,
  allowChunking = false,
  deferSearchIndex = false,
  distDir = path.join(projectRoot, 'dist'),
  stateDirectory = path.join(projectRoot, '.gefei/state'),
  onProgress = () => {},
} = {}) {
  const startedAt = Date.now();
  if (status !== undefined && !['draft', 'ready', 'off'].includes(status)) throw new Error('Import status must be draft, ready or off');
  if (!['draft', 'ready', 'off'].includes(defaultStatus)) throw new Error('Import defaultStatus must be draft, ready or off');
  const pureResources = pureEngine ? await collectPureEngineResources(project, distDir) : null;
  const effectiveAssets = [...project.assets];
  if (pureResources) {
    const seenAssetPaths = new Set(effectiveAssets.map((asset) => asset.path));
    for (const asset of pureResources.imageAssets) {
      if (!seenAssetPaths.has(asset.path)) {
        seenAssetPaths.add(asset.path);
        effectiveAssets.push(asset);
      }
    }
  }
  const mergedStyleCss = pureResources?.styleCss
    ? (project.theme['style.css'] ? `${project.theme['style.css']}\n${pureResources.styleCss}` : pureResources.styleCss)
    : project.theme['style.css'];
  const mergedScriptJs = pureResources?.scriptJs
    ? (project.theme['script.js'] ? `${project.theme['script.js']}\n${pureResources.scriptJs}` : pureResources.scriptJs)
    : project.theme['script.js'];
  const effectiveTheme = {
    ...project.theme,
    ...(mergedStyleCss ? { 'style.css': mergedStyleCss } : {}),
    ...(mergedScriptJs ? { 'script.js': mergedScriptJs } : {}),
  };
  const selectedRawPages = selectPages(project.pages, paths);
  const syncHashByPath = new Map(
    selectedRawPages.map((page) => [
      page.path,
      computePageSyncHash(page, { pureEngine, pureResources, effectiveAssets }),
    ]),
  );
  const current = await client.call('get_site', { site });
  const remote = current.site || current;
  const siteId = remote.id;
  if (!siteId || !remote.domain) throw new Error('get_site returned no site identity');
  // Bind to the immutable site ID after resolving a domain once.
  site = siteId;
  const identity = sha256(`${client.endpoint.origin}${client.endpoint.pathname}/${siteId}`);
  const stateFile = path.join(stateDirectory, `${identity}.json`);
  let state = { assets: {}, theme: {}, pages: {}, pageHashes: {}, pageStatuses: {} };
  try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  state.assets ||= {};
  state.theme ||= {};
  state.pages ||= {};
  state.pageHashes ||= {};
  state.pageStatuses ||= {};
  let saveQueue = Promise.resolve();
  const saveState = () => {
    const snapshot = JSON.stringify(state, null, 2) + '\n';
    saveQueue = saveQueue.then(async () => {
      await mkdir(stateDirectory, { recursive: true });
      const temporary = `${stateFile}.tmp`;
      await writeFile(temporary, snapshot);
      await rename(temporary, stateFile);
    });
    return saveQueue;
  };
  let skippedFastPages = 0;
  let candidatePages = selectedRawPages;
  if (fast && !paths && Boolean(state.pureEngine) === Boolean(pureEngine)) {
    candidatePages = selectedRawPages.filter((page) => {
      const hasRemote = Boolean(state.pages[page.path]);
      const expectedSyncHash = syncHashByPath.get(page.path);
      const sameHash = Boolean(expectedSyncHash && state.pageHashes[page.path] === expectedSyncHash);
      const sameStatus = !status || state.pageStatuses[page.path] === status;
      return !(hasRemote && sameHash && sameStatus);
    });
    skippedFastPages = selectedRawPages.length - candidatePages.length;
  }
  const targetPages = pureEngine
    ? candidatePages.map((page) => ({
      ...page,
      content: transformPureEngineEnvelope(page.content, pureResources),
    }))
    : candidatePages;
  const themeVersions = {};
  const pageVersions = {};
  const remoteThemes = {};
  const remotePages = {};
  const savedMapping = Object.fromEntries(effectiveAssets
    .filter((asset) => state.assets[asset.path]?.sha256 === asset.sha256)
    .map((asset) => [asset.path, state.assets[asset.path].url]));
  await mapPool(Object.keys(effectiveTheme), concurrency, async (name) => {
    const latest = await readOptional(client, 'theme_read', { site, path: name });
    const file = latest?.file || latest;
    const sha = file?.sha;
    remoteThemes[name] = file;
    if (latest && !sha) throw new Error(`theme_read returned no revision for ${name}`);
    if (state.theme[name] && state.theme[name] !== sha && file?.content !== substitute(effectiveTheme[name], savedMapping)) throw new Error(`Remote theme changed since the last import ${name}. Read and merge that version before importing again.`);
    themeVersions[name] = sha || 'new';
  });
  await mapPool(targetPages, concurrency, async (page) => {
    const latest = await readOptional(client, 'page_read', { site, path: page.path });
    remotePages[page.path] = latest?.page || latest;
    const revision = (latest?.page || latest)?.updated_at;
    if (latest && !Number.isFinite(revision)) throw new Error(`page_read returned no revision for ${page.path}`);
    const { source, ...expected } = substitute(page, savedMapping);
    const sameContent = matchesPage(remotePages[page.path], expected);
    if (state.pages[page.path] && state.pages[page.path] !== revision && !sameContent) throw new Error(`Remote page changed since the last import ${page.path}. Read and merge that version before importing again.`);
    pageVersions[page.path] = revision || 0;
  });
  const plan = {
    target: { id: siteId, domain: remote.domain },
    write,
    fast: Boolean(fast),
    pureEngine: Boolean(pureEngine),
    theme: Object.keys(effectiveTheme),
    pages: targetPages.map((page) => page.path),
    assets: effectiveAssets.length,
    ...(pureResources ? { unsupportedAssets: pureResources.unsupportedAssets } : {}),
  };
  if (!write) return plan;

  onProgress('Uploading assets');
  const mapping = {};
  let uploadedAssets = 0;
  let skippedAssets = 0;
  const pendingAssets = [];
  for (const asset of effectiveAssets) {
    const saved = state.assets[asset.path];
    if (saved?.sha256 === asset.sha256) {
      mapping[asset.path] = saved.url;
      skippedAssets++;
    } else {
      pendingAssets.push(asset);
    }
  }
  if (pendingAssets.length) {
    const CHUNK_SIZE = 45;
    for (let offset = 0; offset < pendingAssets.length; offset += CHUNK_SIZE) {
      const chunk = pendingAssets.slice(offset, offset + CHUNK_SIZE);
      const upload = await client.call('asset_upload_url', { site, note: 'Game wiki template artwork' });
      const baseUploadUrl = new URL(upload.upload_url || upload.url);
      if (baseUploadUrl.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(baseUploadUrl.hostname)) throw new Error('Asset upload URL must use HTTPS');
      await mapPool(chunk, concurrency, async (asset) => {
        const uploadUrl = new URL(baseUploadUrl.href);
        uploadUrl.searchParams.set('name', path.basename(asset.path));
        uploadUrl.searchParams.set('note', asset.note);
        let response;
        let lastError;
        for (let attempt = 0; attempt < 6; attempt++) {
          try {
            lastError = null;
            response = await fetch(uploadUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), body: await readFile(asset.absoluteFile) });
            if (response.status !== 429 && response.status < 500) break;
          } catch (err) {
            lastError = err;
            response = null;
          }
          const retryAfter = Number(response?.headers?.get?.('retry-after')) || 0;
          const waitMs = Math.min(20_000, Math.max(retryAfter * 1000, 2000 * (attempt + 1)));
          await new Promise((r) => setTimeout(r, waitMs));
        }
        if (lastError) throw lastError;
        if (!response || !response.ok) throw new Error(`Asset upload failed HTTP ${response?.status}`);
        const result = await response.json();
        if (result.error || !result.url?.startsWith('/_a/')) throw new Error(`Asset upload returned no asset path for ${asset.file}`);
        mapping[asset.path] = result.url;
        state.assets[asset.path] = { sha256: asset.sha256, url: result.url };
        uploadedAssets++;
        await saveState();
      });
    }
  }
  const brand = effectiveAssets.find((asset) => asset.brand);
  const shareAsset = effectiveAssets.find((asset) => asset.share);
  const shareKey = shareAsset
    ? mapping[shareAsset.path]
    : (project.shareSvg ? sha256(`${project.shareSvg}\n${project.shareAlt || ''}`) : undefined);
  const brandChanged = Boolean(brand && state.brand !== mapping[brand.path]);
  const shareChanged = Boolean(shareKey && state.share !== shareKey);
  if (brandChanged || shareChanged) {
    const brandArgs = { site };
    if (brand) brandArgs.icon_asset = mapping[brand.path];
    if (shareAsset) brandArgs.share_asset = mapping[shareAsset.path];
    else if (project.shareSvg) brandArgs.share_svg = project.shareSvg;
    if (project.shareAlt && (shareAsset || project.shareSvg)) brandArgs.share_alt = project.shareAlt;
    await client.call('brand_set', brandArgs);
    if (brand) state.brand = mapping[brand.path];
    if (shareKey) state.share = shareKey;
    await saveState();
  }

  const settings = substitute(project.site.settings, mapping);
  if (pureEngine && settings?.data) {
    settings.data = {
      ...settings.data,
      ...(settings.data.migration_fallback
        ? { migration_fallback: transformPureEngineEnvelope(settings.data.migration_fallback, pureResources) }
        : {}),
      ...(settings.data.default_page_envelope
        ? { default_page_envelope: transformPureEngineEnvelope(settings.data.default_page_envelope, pureResources) }
        : {}),
    };
  }
  // data is an entire top-level value in the engine settings merge contract.
  const latestSite = await client.call('get_site', { site });
  const latestSettings = (latestSite.site || latestSite).settings || {};
  if (settings.rss === true && latestSettings.rss === false) {
    settings.rss = false;
  }
  settings.data = { ...latestSettings.data, ...settings.data };
  if (settings.head_html) {
    settings.head_html = mergeHeadHtml(latestSettings.head_html, settings.head_html);
  }
  if (Array.isArray(settings.languages)) {
    settings.languages = mergeLanguages(latestSettings.languages, settings.languages);
  }
  const siteUpdate = {
    site, name: project.site.name, locale: project.site.locale, type: project.site.type, brief: project.site.brief, settings,
  };
  const latestRemote = latestSite.site || latestSite;
  const settingsChanged = Object.entries(settings).some(([key, value]) => !isDeepStrictEqual(latestSettings[key], value));
  if (settingsChanged || ['name', 'locale', 'type', 'brief'].some((key) => latestRemote[key] !== siteUpdate[key])) await client.call('update_site', siteUpdate);
  onProgress('Writing theme files');
  let writtenThemes = 0;
  let skippedThemes = 0;
  await mapPool(Object.entries(effectiveTheme), concurrency, async ([name, content]) => {
    const desired = substitute(content, mapping);
    if (remoteThemes[name]?.content === desired) {
      state.theme[name] = themeVersions[name];
      skippedThemes++;
      await saveState();
      return;
    }
    const result = await client.call('theme_put', { site, path: name, content: desired, base_sha: themeVersions[name] });
    const latest = result.sha ? result : await client.call('theme_read', { site, path: name });
    state.theme[name] = (latest.file || latest).sha;
    if (!state.theme[name]) throw new Error(`Theme revision missing after writing ${name}`);
    writtenThemes++;
    await saveState();
  });
  onProgress('Writing draft pages');
  let writtenPages = 0;
  let skippedPages = 0;
  const chunkedPages = [];
  await mapPool(targetPages, concurrency, async (page) => {
    const substituted = substitute(page, mapping);
    const { source, ...rawPageData } = substituted;
    const pageData = pureEngine
      ? await offloadOversizedHtml(page.path, rawPageData, client, site, chunkedPages, { allowChunking })
      : rawPageData;
    const currentPage = remotePages[page.path];
    // Preserve remote-owned fields (e.g. A/B variants or owner-scheduled published date),
    // while clearing compiler-owned optional fields (e.g. removed FAQ) when omitted locally.
    const baseRemoteContent = { ...currentPage?.content };
    for (const optKey of COMPILER_OPTIONAL_CONTENT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(pageData.content || {}, optKey)) {
        delete baseRemoteContent[optKey];
      }
    }
    const content = { ...baseRemoteContent, ...pageData.content };
    const effectiveStatus = status || currentPage?.status || defaultStatus;
    const args = { ...pageData, content, site, status: effectiveStatus, base_updated_at: pageVersions[page.path] };
    const samePage = matchesPage(currentPage, pageData);
    const syncHash = syncHashByPath.get(page.path);
    if (samePage && (!status || status === currentPage.status)) {
      state.pages[page.path] = pageVersions[page.path];
      if (syncHash) state.pageHashes[page.path] = syncHash;
      state.pageStatuses[page.path] = effectiveStatus;
      skippedPages++;
      await saveState();
      return;
    }
    await client.call('page_upsert', args);
    const latest = await client.call('page_read', { site, path: page.path });
    state.pages[page.path] = (latest.page || latest).updated_at;
    if (!Number.isFinite(state.pages[page.path])) throw new Error(`Page revision missing after writing ${page.path}`);
    if (syncHash) state.pageHashes[page.path] = syncHash;
    state.pageStatuses[page.path] = effectiveStatus;
    writtenPages++;
    await saveState();
  });

  let searchIndexUploaded = false;
  let searchIndexCount = project.searchIndex?.length || 0;
  if (pureEngine && !deferSearchIndex && Array.isArray(project.searchIndex)) {
    const synced = await syncSearchIndex(project, client, site, {
      stateDirectory,
      allowDraftOnly: defaultStatus === 'draft' && !status,
      stateRef: state,
      saveStateFn: saveState,
    });
    searchIndexUploaded = synced.uploaded;
    searchIndexCount = synced.count;
  }
  state.pureEngine = Boolean(pureEngine);
  await saveState();

  return {
    ...plan,
    draftWritten: true,
    ...(pureResources ? {
      pureEngineSummary: {
        enabled: true,
        uploadedImages: pureResources.imageAssets.length,
        styleCssBytes: Buffer.byteLength(pureResources.styleCss, 'utf8'),
        scriptJsBytes: Buffer.byteLength(pureResources.scriptJs || '', 'utf8'),
        hoistedSiteStyles: Boolean(pureResources.hoistSiteStyles),
        hoistedSiteScripts: Boolean(pureResources.hoistSiteScripts || pureResources.strippedScripts?.length),
        searchIndexCount,
        searchIndexUploaded,
        ...(deferSearchIndex ? { searchIndexDeferred: true } : {}),
        chunkedPages,
        missingAssets: pureResources.missingAssets || [],
        unsupportedAssets: pureResources.unsupportedAssets,
      },
    } : {}),
    stats: {
      concurrency,
      uploadedAssets,
      skippedAssets,
      writtenThemes,
      skippedThemes,
      writtenPages,
      skippedPages,
      skippedFastPages,
      durationMs: Date.now() - startedAt,
    },
  };
}
