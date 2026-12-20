import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { splitDocument } from '../export.mjs';

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export const defaultSource = path.join(projectRoot, 'gefeisites/export');
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function escapeXml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function wrapLines(text, maxChars = 34, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.slice(0, maxLines).map((line) => (line.length > maxChars + 4 ? `${line.slice(0, maxChars + 1)}...` : line));
}

export function defaultShareSvg(site = {}) {
  const titleLines = wrapLines(site.name || 'Game Wiki & Guides', 26, 2);
  const briefLines = wrapLines(site.brief || 'Player guides, builds, maps, and verified references.', 52, 2);
  const titleText = titleLines
    .map((line, index) => `<tspan x="84" dy="${index === 0 ? 0 : 68}">${escapeXml(line)}</tspan>`)
    .join('');
  const briefY = titleLines.length > 1 ? 378 : 326;
  const briefText = briefLines
    .map((line, index) => `<tspan x="84" dy="${index === 0 ? 0 : 40}">${escapeXml(line)}</tspan>`)
    .join('');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img">',
    '  <defs>',
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '      <stop offset="0%" stop-color="#0f172a"/>',
    '      <stop offset="60%" stop-color="#1e293b"/>',
    '      <stop offset="100%" stop-color="#0f2942"/>',
    '    </linearGradient>',
    '    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">',
    '      <stop offset="0%" stop-color="#38bdf8"/>',
    '      <stop offset="100%" stop-color="#22d3ee"/>',
    '    </linearGradient>',
    '  </defs>',
    '  <rect width="1200" height="630" fill="url(#bg)"/>',
    '  <rect x="84" y="88" width="120" height="6" rx="3" fill="url(#accent)"/>',
    '  <text x="84" y="148" fill="#38bdf8" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="22" font-weight="700" letter-spacing="3">GAME WIKI &amp; GUIDES</text>',
    `  <text x="84" y="236" fill="#f8fafc" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="56" font-weight="800">${titleText}</text>`,
    briefText ? `  <text x="84" y="${briefY}" fill="#cbd5e1" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="28" font-weight="400">${briefText}</text>` : '',
    '  <rect x="84" y="528" width="1032" height="1" fill="#334155"/>',
    `  <text x="84" y="566" fill="#94a3b8" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="22">${escapeXml(site.locale || 'en')} · Verified Knowledge Base</text>`,
    '</svg>',
  ].filter(Boolean).join('\n');
}

export async function loadProject(source = defaultSource) {
  const json = async (name) => JSON.parse(await readFile(path.join(source, name), 'utf8'));
  const optionalJson = async (name, fallback) => {
    try { return await json(name); } catch (error) {
      if (error.code === 'ENOENT') return fallback;
      throw error;
    }
  };
  const site = await json('site.json');
  const pages = await json('pages.json');
  const notFound = await json('404.json');
  const searchIndex = await optionalJson('search-index.json', []);
  const assetPathsRaw = await optionalJson('asset-paths.json', []);
  const assetsSha256 = sha256(JSON.stringify(assetPathsRaw));
  const theme = {};
  for (const name of ['layout.html', 'page.html', '404.html']) theme[name] = await readFile(path.join(source, 'theme', name), 'utf8');
  try {
    theme['style.css'] = await readFile(path.join(source, 'theme', 'style.css'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    theme['script.js'] = await readFile(path.join(source, 'theme', 'script.js'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const icon = path.join(projectRoot, 'public/brand-mark-512.png');
  const bytes = await readFile(icon);
  const assets = [{ path: '/brand-mark-512.png', file: 'public/brand-mark-512.png', absoluteFile: icon, brand: true, bytes: bytes.length, sha256: sha256(bytes), note: 'Original template brand mark' }];
  for (const rel of ['og-default.png', 'images/og-default.png', 'og-default.jpg']) {
    const sharePath = path.join(projectRoot, 'public', rel);
    try {
      const shareBytes = await readFile(sharePath);
      assets.push({ path: `/${rel}`, file: `public/${rel}`, absoluteFile: sharePath, share: true, bytes: shareBytes.length, sha256: sha256(shareBytes), note: 'Default social share image' });
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const shareSvg = defaultShareSvg(site);
  const shareAlt = `${site.name} — ${site.brief || 'Game Wiki & Guides'}`.slice(0, 420);
  return { site, pages, notFound, theme, source, assets, shareSvg, shareAlt, searchIndex, assetsSha256 };
}

function stripCssComments(css = '') {
  return String(css).replace(/\/\*[\s\S]*?\*\//g, '');
}

function unescapeCssIdent(ident = '') {
  return ident.replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (_, esc) => {
    if (/^[0-9a-fA-F]/.test(esc)) {
      const code = parseInt(esc.trim(), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : esc;
    }
    return esc;
  });
}

function splitTopLevelCss(css = '') {
  const blocks = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    const start = i;
    let inQuote = null;
    while (i < n) {
      const ch = css[i];
      if (inQuote) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inQuote) inQuote = null;
          i++;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        i++;
        continue;
      }
      if (ch === '{' || ch === ';') break;
      i++;
    }
    if (i >= n) break;
    if (css[i] === ';') {
      blocks.push({ type: 'at', raw: css.slice(start, i + 1).trim() });
      i++;
      continue;
    }
    const prelude = css.slice(start, i).trim();
    i++;
    const bodyStart = i;
    let depth = 1;
    inQuote = null;
    while (i < n && depth > 0) {
      const ch = css[i];
      if (inQuote) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inQuote) inQuote = null;
          i++;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        i++;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    const body = css.slice(bodyStart, Math.max(bodyStart, i - 1));
    blocks.push({ type: 'block', prelude, body });
  }
  return blocks;
}

function splitSelectors(selectorText = '') {
  const out = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let quote = null;
  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === ',' && paren === 0 && bracket === 0) {
      out.push(selectorText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = selectorText.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function isSelectorUsed(selector, usedTokens) {
  if (/^(:root|html|body|\*|::?before|::?after|::backdrop|@)/.test(selector)) return true;
  const stripped = selector
    .replace(/(?<!\\)\[(?:[^\]\\]|\\.)*\]/g, '')
    .replace(/:(?:where|is|not|has)\([^)]*\)/g, '');
  const classes = [...stripped.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => unescapeCssIdent(m[1]));
  const ids = [...stripped.matchAll(/#((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => unescapeCssIdent(m[1]));
  for (const cls of classes) {
    if (cls === 'dark' || cls === 'black') continue;
    if (!usedTokens.has(cls)) return false;
  }
  for (const id of ids) {
    if (!usedTokens.has(id)) return false;
  }
  return true;
}

export function pruneCssBlock(cssText, usedTokens = null) {
  const rawBlocks = [];
  const seenAt = new Set();
  const rulePositions = new Map();
  const placeBlock = (sig, text, keepFirst = false) => {
    if (rulePositions.has(sig)) {
      if (keepFirst) return;
      rawBlocks[rulePositions.get(sig)] = null;
    }
    rulePositions.set(sig, rawBlocks.length);
    rawBlocks.push(text);
  };
  for (const item of splitTopLevelCss(cssText)) {
    if (item.type === 'at') {
      if (!seenAt.has(item.raw)) {
        seenAt.add(item.raw);
        rawBlocks.push(item.raw);
      }
      continue;
    }
    const { prelude, body } = item;
    if (/^@(?:keyframes|-webkit-keyframes|font-face|property)\b/i.test(prelude)) {
      const normalized = `${prelude} {\n  ${body.trim()}\n}`;
      placeBlock(normalized, normalized);
    } else if (/^@(?:media|supports|layer|container)\b/i.test(prelude)) {
      const inner = pruneCssBlock(body, usedTokens);
      if (inner.trim()) {
        const normalized = `${prelude} {\n${inner}\n}`;
        placeBlock(normalized, normalized, /^@layer\b/i.test(prelude));
      }
    } else {
      const selectors = splitSelectors(prelude);
      const keptSelectors = usedTokens ? selectors.filter((sel) => isSelectorUsed(sel, usedTokens)) : selectors;
      if (keptSelectors.length > 0) {
        const selectorKey = keptSelectors.join(', ');
        const normalizedBody = body.trim();
        const sig = `${selectorKey}::${normalizedBody}`;
        placeBlock(sig, `${selectorKey} {\n  ${normalizedBody}\n}`);
      }
    }
  }
  return rawBlocks.filter(Boolean).join('\n');
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function buildThemeSketch(theme = {}, k = 4, sketchSize = 256) {
  const htmlParts = [];
  const cssParts = [];
  for (const [name, content] of Object.entries(theme || {})) {
    if (typeof content !== 'string') continue;
    if (name.endsWith('.css')) cssParts.push(content);
    else if (name.endsWith('.html')) htmlParts.push(content);
  }
  const tokens = [];
  for (const m of htmlParts.join('\n').toLowerCase().matchAll(/<\/?[a-z0-9-]+|\bclass\s*=\s*["']([^"']+)["']/g)) {
    if (m[1]) tokens.push(...m[1].split(/\s+/).filter(Boolean));
    else tokens.push(m[0]);
  }
  for (const m of stripCssComments(cssParts.join('\n')).toLowerCase().matchAll(/[.#]?[a-z_][a-z0-9_-]*|--[a-z0-9_-]+/g)) {
    tokens.push(m[0]);
  }
  const hashes = new Set();
  if (tokens.length < k) {
    if (tokens.length) hashes.add(fnv1a32(tokens.join(' ')));
  } else {
    for (let i = 0; i <= tokens.length - k; i++) {
      hashes.add(fnv1a32(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]} ${tokens[i + 3]}`));
    }
  }
  return [...hashes].sort((a, b) => a - b).slice(0, sketchSize);
}

export function computeThemeSimilarity(themeA, themeB) {
  const a = buildThemeSketch(themeA);
  const b = buildThemeSketch(themeB);
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const limit = Math.min(256, Math.max(a.length, b.length));
  const smallest = [...new Set([...a, ...b])].sort((x, y) => x - y).slice(0, limit);
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const h of smallest) {
    if (setA.has(h) && setB.has(h)) shared++;
  }
  return smallest.length ? shared / smallest.length : 0;
}

export async function collectPureEngineResources(project, distDir = path.join(projectRoot, 'dist')) {
  const MAX_ASSET_BYTES = 5 * 1024 * 1024;
  const stylesheetHrefs = [];
  const stylesheetSet = new Set();
  const loadedStylesheets = [];
  const scriptHrefs = [];
  const scriptSet = new Set();
  const nonModuleScriptHrefs = new Set();
  const inlinedScripts = {};
  const loadedHoistedScripts = [];
  const hoistedScriptChunks = [];
  const siteScriptsSeen = new Set();
  const imagePaths = new Set();
  const unsupportedAssets = new Set();
  const missingAssets = new Set();
  const siteStyleBuckets = { design: [], palette: [], modules: [] };
  const siteStyleSeen = { design: new Set(), palette: new Set(), modules: new Set() };
  const extraEnvelopes = [
    project.site?.settings?.data?.migration_fallback,
    project.site?.settings?.data?.default_page_envelope,
  ].filter(Boolean).map((env) => ({ content: env }));
  const allDocs = [...project.pages, ...(project.notFound ? [project.notFound] : []), ...extraEnvelopes];
  const usedTokens = new Set([
    'dark', 'black', 'broken', 'copied', 'active', 'open', 'is-open',
    'pagefind-ui__result-link', 'pagefind-ui__result-title',
    'pagefind-ui__result-excerpt', 'pagefind-ui__result-nested', 'pagefind-ui__result-tags',
    'pagefind-ui__result-tag', 'pagefind-ui__loading', 'pagefind-ui__message',
    'pagefind-ui__button', 'pagefind-ui__search-input', 'pagefind-ui__search-clear',
    'sr-only', 'prose', 'prose-lg', 'prose-invert',
  ]);

  const collectTokens = (text = '') => {
    const str = String(text);
    for (const match of str.matchAll(/class(?:Name)?\s*=\s*["']([^"']+)["']/gi)) {
      for (const tok of match[1].split(/\s+/)) {
        if (tok) usedTokens.add(tok);
      }
    }
    for (const match of str.matchAll(/[A-Za-z0-9_:\/.\[\]-]{2,}/g)) {
      usedTokens.add(match[0]);
    }
  };

  if (project.theme && typeof project.theme === 'object') {
    for (const tpl of Object.values(project.theme)) {
      if (typeof tpl === 'string') collectTokens(tpl);
    }
  }

  const scanAssets = (text = '') => {
    for (const match of String(text).matchAll(/\/(?:_astro|images)\/[^"')\s<>]+\.(?:webp|png|jpe?g|gif|svg|avif)/gi)) {
      imagePaths.add(match[0]);
    }
    for (const match of String(text).matchAll(/\/(?:models|_astro|pagefind)\/[^"')\s<>]+\.(?:glb|wasm)/gi)) {
      unsupportedAssets.add(match[0]);
    }
  };

  const scanText = (text = '') => {
    collectTokens(text);
    scanAssets(text);
  };

  const scanScripts = (text = '') => {
    const str = String(text);
    for (const match of str.matchAll(/<script\b([^>]*)src=["'](\/(?:_astro|scripts)\/[^"']+\.js(?:\?[^"']*)?)["']([^>]*)><\/script>/gi)) {
      const attrs = `${match[1] || ''} ${match[3] || ''}`;
      const href = match[2];
      if (!href) continue;
      if (!scriptSet.has(href)) {
        scriptSet.add(href);
        scriptHrefs.push(href);
      }
      if (href.startsWith('/scripts/') && !/\btype\s*=\s*["']module["']/i.test(attrs)) {
        nonModuleScriptHrefs.add(href);
      }
    }
    for (const match of str.matchAll(/<script\b([^>]*)\bdata-site-script\s*=\s*["']([a-z0-9_-]+)["']([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=/i.test(`${match[1] || ''} ${match[3] || ''}`)) continue;
      const id = match[2].toLowerCase();
      const body = match[4].trim();
      if (body && !siteScriptsSeen.has(id)) {
        siteScriptsSeen.add(id);
        collectTokens(body);
        scanAssets(body);
        hoistedScriptChunks.push(`/* site-script:${id} */\n;(() => {\n${body}\n})();`);
      }
    }
  };

  for (const page of allDocs) {
    const head = String(page.content?.source_head || '');
    for (const match of head.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\/_astro\/[^"']+\.css)["'][^>]*>|<link\b[^>]*href=["'](\/_astro\/[^"']+\.css)["'][^>]*rel=["']stylesheet["'][^>]*>/gi)) {
      const href = match[1] || match[2];
      if (href && !stylesheetSet.has(href)) {
        stylesheetSet.add(href);
        stylesheetHrefs.push(href);
      }
    }
    for (const styleMatch of head.matchAll(/<style\b[^>]*\bdata-site-style=["'](design|palette|modules)["'][^>]*>([\s\S]*?)<\/style>/gi)) {
      const bucket = styleMatch[1].toLowerCase();
      const cssBody = styleMatch[2].trim();
      if (cssBody && siteStyleBuckets[bucket] && !siteStyleSeen[bucket].has(cssBody)) {
        siteStyleSeen[bucket].add(cssBody);
        siteStyleBuckets[bucket].push(cssBody);
        scanAssets(cssBody);
      }
    }
    scanText(page.content?.html_attributes);
    scanText(page.content?.body_attributes);
    scanText(head);
    scanText(page.content?.html);
    scanScripts(head);
    scanScripts(page.content?.html);
    scanScripts(page.content?.document_tail);
    if (typeof page.content?.image === 'string' && page.content.image.startsWith('/')) {
      scanAssets(page.content.image);
    }
  }

  for (const href of scriptHrefs) {
    const cleanHref = href.split('?')[0];
    const jsPath = path.resolve(distDir, `.${cleanHref}`);
    try {
      const js = await readFile(jsPath, 'utf8');
      if (/\bimport\s+[\s\S]*?\bfrom\b|\bimport\s*['"]/.test(js)) {
        unsupportedAssets.add(href);
      } else if (nonModuleScriptHrefs.has(href) && !/\bexport\b/.test(js)) {
        loadedHoistedScripts.push(href);
        collectTokens(js);
        scanAssets(js);
        hoistedScriptChunks.push(`/* ${href} */\n;(() => {\n${js.trim()}\n})();`);
      } else {
        inlinedScripts[href] = js.replace(/<\/script/gi, '<\\/script');
        collectTokens(js);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missingAssets.add(href);
    }
  }

  const cssChunks = [];
  for (const href of stylesheetHrefs) {
    const cssPath = path.resolve(distDir, `.${href}`);
    try {
      const css = await readFile(cssPath, 'utf8');
      loadedStylesheets.push(href);
      cssChunks.push(`/* ${href} */\n${css}`);
      scanAssets(css);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missingAssets.add(href);
    }
  }

  const prunedCss = pruneCssBlock(stripCssComments(cssChunks.join('\n')), usedTokens);
  const hoistedSiteCss = ['design', 'palette', 'modules']
    .map((bucket) => (siteStyleBuckets[bucket].length
      ? pruneCssBlock(stripCssComments(siteStyleBuckets[bucket].join('\n')), null)
      : ''))
    .filter(Boolean)
    .join('\n');
  const combinedCss = [prunedCss, hoistedSiteCss].filter(Boolean).join('\n');

  const existingPaths = new Set((project.assets || []).map((asset) => asset.path));
  const imageAssets = [];
  for (const assetPath of [...imagePaths].sort()) {
    if (existingPaths.has(assetPath)) continue;
    const diskPath = path.resolve(distDir, `.${assetPath}`);
    try {
      const bytes = await readFile(diskPath);
      if (bytes.length <= MAX_ASSET_BYTES) {
        imageAssets.push({
          path: assetPath,
          file: `dist${assetPath}`,
          absoluteFile: diskPath,
          bytes: bytes.length,
          sha256: sha256(bytes),
          note: 'Pure-engine static asset',
        });
      } else {
        unsupportedAssets.add(assetPath);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missingAssets.add(assetPath);
    }
  }

  const scriptJs = hoistedScriptChunks.join('\n');

  return {
    styleCss: combinedCss,
    scriptJs,
    strippedStylesheets: loadedStylesheets,
    strippedScripts: loadedHoistedScripts,
    hoistSiteStyles: Boolean(hoistedSiteCss),
    hoistSiteScripts: siteScriptsSeen.size > 0,
    inlinedScripts,
    imageAssets,
    unsupportedAssets: [...unsupportedAssets].sort(),
    missingAssets: [...missingAssets].sort(),
  };
}

const AB_RUNNER = '<script data-gf-ab-runner>(function(){try{var el=document.getElementById(\'gf-ab-patch\');if(!el)return;var p=JSON.parse(el.textContent||\'{}\');if(p.text)for(var s in p.text){var n=document.querySelector(s);if(n)n.textContent=p.text[s];}if(p.html)for(var s in p.html){var n=document.querySelector(s);if(n)n.innerHTML=p.html[s];}if(p.attr)for(var s in p.attr){var n=document.querySelector(s);if(n)for(var k in p.attr[s])n.setAttribute(k,p.attr[s][k]);}if(Array.isArray(p.hide))p.hide.forEach(function(s){document.querySelectorAll(s).forEach(function(n){n.hidden=true;});});if(p.addClass)for(var s in p.addClass){document.querySelectorAll(s).forEach(function(n){String(p.addClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.add(c);});});}if(p.removeClass)for(var s in p.removeClass){document.querySelectorAll(s).forEach(function(n){String(p.removeClass[s]).split(/\\s+/).filter(Boolean).forEach(function(c){n.classList.remove(c);});});}}catch(_){}})();</script>';

export function renderPage(project, page) {
  const escape = (text = '') => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(page.title)}</title><meta name="description" content="${escape(page.description)}">`;
  const content = page.content;
  const abHead = content.ab_css ? `<style data-gf-ab-css>${content.ab_css}</style>` : '';
  const abBody = content.ab_patch ? `<script type="application/json" id="gf-ab-patch">${content.ab_patch}</script>${AB_RUNNER}` : '';
  return `<!DOCTYPE html>\n<html${content.html_attributes}>\n<head>${head}${content.source_head}${abHead}</head>\n<body${content.body_attributes}>${content.html}${abBody}</body>${content.document_tail}`;
}

const PLACEHOLDER_PATTERNS = [
  /Check the official Zoopedia page for category-specific/i,
  /\bLorem ipsum\b/i,
  /(?<![A-Za-z0-9_])(?:TODO|TBD)(?![A-Za-z0-9_])/,
];

function stripHtmlText(fragment = '') {
  return String(fragment).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function auditPageQuality(page) {
  const issues = [];
  const pagePath = page?.path || '<unknown>';
  const desc = String(page?.description || '').trim();
  const openParens = (desc.match(/\(/g) || []).length;
  const closeParens = (desc.match(/\)/g) || []).length;
  if (openParens !== closeParens) {
    issues.push(`${pagePath}: unbalanced parentheses in description`);
  }

  const html = String(page?.content?.html || '');
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const scanHtml = mainMatch ? mainMatch[1] : html;

  const h2Matches = [...scanHtml.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
  for (let i = 0; i < h2Matches.length; i += 1) {
    const start = h2Matches[i].index + h2Matches[i][0].length;
    const end = i + 1 < h2Matches.length ? h2Matches[i + 1].index : scanHtml.length;
    const between = scanHtml.slice(start, end);
    if (!stripHtmlText(between) && !/<img\b|<svg\b/i.test(between)) {
      issues.push(`${pagePath}: empty <h2> section (${stripHtmlText(h2Matches[i][1])})`);
    }
  }

  for (const tbodyMatch of scanHtml.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gi)) {
    if (!stripHtmlText(tbodyMatch[1])) {
      issues.push(`${pagePath}: empty <tbody></table>`);
    }
  }

  const plainText = stripHtmlText(scanHtml);
  for (const pat of PLACEHOLDER_PATTERNS) {
    if (pat.test(plainText)) {
      issues.push(`${pagePath}: placeholder copy matched (${pat.source})`);
    }
  }
  // Only flag <img> tags missing the alt attribute entirely; empty alt="" on decorative images is valid.
  for (const imgMatch of scanHtml.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt\s*=/i.test(imgMatch[0])) {
      issues.push(`${pagePath}: <img> missing alt attribute`);
    }
  }

  return issues;
}

export async function auditProject(project) {
  const qualityIssues = [];
  for (const page of project.pages) {
    qualityIssues.push(...auditPageQuality(page));
  }
  if (qualityIssues.length) {
    throw new Error(`Page quality gate failed:\n${qualityIssues.join('\n')}`);
  }
  for (const page of [...project.pages, project.notFound]) {
    const original = splitDocument(await readFile(path.join(projectRoot, 'dist', page.source.file), 'utf8'), page.content);
    if (original.body !== page.content.html) throw new Error(`Body differs from source ${page.path}`);
    if (original.presentationHead !== page.content.source_head) throw new Error(`Presentation head differs from source ${page.path}`);
    if (original.documentTail !== page.content.document_tail) throw new Error(`Document tail differs from source ${page.path}`);
    if (sha256(original.body) !== page.source.body_sha256) throw new Error(`Source hash mismatch ${page.path}`);
    const rendered = splitDocument(renderPage(project, page), page.content);
    if (rendered.body !== original.body) throw new Error(`Rendered body differs from source ${page.path}`);
    if (rendered.documentTail !== original.documentTail) throw new Error(`Rendered tail differs from source ${page.path}`);
  }
  return { pages: project.pages.length, sourceDocuments: project.pages.length + 1, bodyAndPresentationHead: 'identical' };
}
