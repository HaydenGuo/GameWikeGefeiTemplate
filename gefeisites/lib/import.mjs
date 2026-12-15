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

function matchesPage(current, desired) {
  return current && Object.entries(desired).every(([key, value]) => {
    if (key === 'content') {
      return Object.entries(value).every(([field, expected]) => isDeepStrictEqual(current.content?.[field], expected));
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

const CHUNK_LOADER_SCRIPT = `<script>(function(){var el=document.querySelector('[data-gf-chunks]');if(!el)return;var m=location.pathname.match(/^(\\/_preview\\/[^/]+)/);var pfx=m?m[1]:'';var urls=el.getAttribute('data-gf-chunks').split(',').filter(Boolean).map(function(u){return pfx+u;});Promise.all(urls.map(function(u){return fetch(u).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});})).then(function(parts){var h=parts.map(function(p){return p.html||'';}).join('');if(pfx)h=h.replace(/([\"'])(\\/_a\\/)/g,'$1'+pfx+'$2');el.outerHTML=h;(window.__gfRunAfterChunks||[]).forEach(function(fn){try{fn();}catch(e){console.error(e);}});}).catch(function(e){console.error(e);el.textContent='Failed to load page sections.';});})();</script>`;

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

function findChunkBoundaries(html = '') {
  const mainMatch = /<main\b[^>]*>/i.exec(html);
  const searchFrom = mainMatch ? mainMatch.index + mainMatch[0].length : 0;
  const keepBudget = 240_000;
  let extractStart = -1;
  // Prefer a top-level closing tag boundary after keeping an initial readable slice.
  for (const tag of ['</section>', '</details>', '</article>', '</div>']) {
    const idx = html.indexOf(tag, Math.min(html.length, searchFrom + Math.min(keepBudget, Math.floor(html.length * 0.25))));
    if (idx > searchFrom) {
      extractStart = idx + tag.length;
      break;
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
  if (extractEnd - extractStart < 40_000) return null;
  return { extractStart, extractEnd };
}

async function offloadOversizedHtml(pagePath, pageData, client, site) {
  const html = pageData.content?.html;
  if (!html || Buffer.byteLength(JSON.stringify(pageData.content), 'utf8') <= 460_000) {
    return pageData;
  }
  const bounds = findChunkBoundaries(html);
  if (!bounds) return pageData;
  const { extractStart, extractEnd } = bounds;
  const slugPrefix = (pagePath || 'page').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'home';
  const extracted = html.slice(extractStart, extractEnd);
  const slices = sliceUtf8Chunks(extracted, 160_000);
  const chunkUrls = [];
  for (let i = 0; i < slices.length; i++) {
    const key = `${slugPrefix}-${i + 1}`;
    await client.call('data_put', {
      site,
      collection: 'page-chunks',
      items: [{ key, value: { html: slices[i] } }],
    });
    chunkUrls.push(`/_d/page-chunks/${key}`);
  }
  let nextHtml = html.slice(0, extractStart)
    + `<div data-gf-chunks="${chunkUrls.join(',')}" class="my-6 rounded-xl border border-border bg-muted/20 p-4 text-sm text-muted-foreground">Loading remaining page sections…</div>`
    + html.slice(extractEnd);
  nextHtml = nextHtml.replace(
    /<script data-gf-deferred-script>([\s\S]*?)<\/script>/g,
    (_, code) => `<script>window.__gfRunAfterChunks=window.__gfRunAfterChunks||[];window.__gfRunAfterChunks.push(function(){${code}});</script>`,
  );
  nextHtml += CHUNK_LOADER_SCRIPT;
  return {
    ...pageData,
    content: {
      ...pageData.content,
      html: nextHtml,
    },
  };
}

export async function importProject(project, client, site, {
  write = false,
  status,
  concurrency = 6,
  paths,
  fast = false,
  pureEngine = false,
  distDir = path.join(projectRoot, 'dist'),
  stateDirectory = path.join(projectRoot, '.gefei/state'),
  onProgress = () => {},
} = {}) {
  const startedAt = Date.now();
  if (status !== undefined && !['draft', 'ready', 'off'].includes(status)) throw new Error('Import status must be draft, ready or off');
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
  const effectiveTheme = {
    ...project.theme,
    ...(mergedStyleCss ? { 'style.css': mergedStyleCss } : {}),
  };
  const selectedRawPages = selectPages(project.pages, paths);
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
      const sameHash = Boolean(page.source?.document_sha256 && state.pageHashes[page.path] === page.source.document_sha256);
      const sameStatus = !status || state.pageStatuses[page.path] === status;
      return !(hasRemote && sameHash && sameStatus);
    });
    skippedFastPages = selectedRawPages.length - candidatePages.length;
  }
  const hasPurePageTransforms = Boolean(
    pureResources && (pureResources.strippedStylesheets?.length || Object.keys(pureResources.inlinedScripts || {}).length),
  );
  const targetPages = hasPurePageTransforms
    ? candidatePages.map((page) => ({
      ...page,
      content: {
        ...page.content,
        source_head: inlinePureEngineScripts(
          stripStylesheets(page.content?.source_head, pureResources.strippedStylesheets),
          pureResources.inlinedScripts,
        ),
        html: inlinePureEngineScripts(page.content?.html, pureResources.inlinedScripts),
        document_tail: inlinePureEngineScripts(page.content?.document_tail, pureResources.inlinedScripts),
      },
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
  if (hasPurePageTransforms && settings?.data?.migration_fallback) {
    const fb = settings.data.migration_fallback;
    settings.data = {
      ...settings.data,
      migration_fallback: {
        ...fb,
        ...(fb.source_head !== undefined
          ? {
            source_head: inlinePureEngineScripts(
              stripStylesheets(fb.source_head, pureResources.strippedStylesheets),
              pureResources.inlinedScripts,
            ),
          }
          : {}),
        ...(fb.html !== undefined ? { html: inlinePureEngineScripts(fb.html, pureResources.inlinedScripts) } : {}),
        ...(fb.document_tail !== undefined
          ? { document_tail: inlinePureEngineScripts(fb.document_tail, pureResources.inlinedScripts) }
          : {}),
      },
    };
  }
  // data is an entire top-level value in the engine settings merge contract.
  const latestSite = await client.call('get_site', { site });
  const latestSettings = (latestSite.site || latestSite).settings || {};
  settings.data = { ...latestSettings.data, ...settings.data };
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
  await mapPool(targetPages, concurrency, async (page) => {
    const substituted = substitute(page, mapping);
    const { source, ...rawPageData } = substituted;
    const pageData = pureEngine ? await offloadOversizedHtml(page.path, rawPageData, client, site) : rawPageData;
    const currentPage = remotePages[page.path];
    // Content imports preserve the owner's readiness and scheduling decisions.
    const content = { ...currentPage?.content, ...pageData.content };
    const effectiveStatus = status || currentPage?.status || 'draft';
    const args = { ...pageData, content, site, status: effectiveStatus, base_updated_at: pageVersions[page.path] };
    const samePage = matchesPage(currentPage, pageData);
    if (samePage && (!status || status === currentPage.status)) {
      state.pages[page.path] = pageVersions[page.path];
      if (source?.document_sha256) state.pageHashes[page.path] = source.document_sha256;
      state.pageStatuses[page.path] = effectiveStatus;
      skippedPages++;
      await saveState();
      return;
    }
    await client.call('page_upsert', args);
    const latest = await client.call('page_read', { site, path: page.path });
    state.pages[page.path] = (latest.page || latest).updated_at;
    if (!Number.isFinite(state.pages[page.path])) throw new Error(`Page revision missing after writing ${page.path}`);
    if (source?.document_sha256) state.pageHashes[page.path] = source.document_sha256;
    state.pageStatuses[page.path] = effectiveStatus;
    writtenPages++;
    await saveState();
  });

  let searchIndexUploaded = false;
  if (pureEngine && Array.isArray(project.searchIndex) && project.searchIndex.length > 0) {
    const searchSha = sha256(JSON.stringify(project.searchIndex));
    if (state.searchIndexSha256 !== searchSha) {
      await client.call('data_put', {
        site,
        collection: 'search',
        items: [{ key: 'index', value: project.searchIndex }],
      });
      state.searchIndexSha256 = searchSha;
      searchIndexUploaded = true;
      await saveState();
    }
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
        searchIndexCount: project.searchIndex?.length || 0,
        searchIndexUploaded,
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
