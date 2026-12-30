/**
 * check-seo-gates.ts
 *
 * Pre-publish SEO gate for built HTML in dist/.
 * Catches heading skips, missing/duplicate H1, leaked template metadata,
 * missing alt attributes (while permitting decorative alt=""), invalid JSON-LD,
 * missing FAQPage schema on populated /faq/ routes, and truncated descriptions.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SeoAuditResult {
  errors: string[];
  warnings: string[];
}

function countFaqPageTypes(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((sum, item) => sum + countFaqPageTypes(item), 0);
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    const nodeType = record['@type'];
    const selfCount =
      nodeType === 'FAQPage' || (Array.isArray(nodeType) && nodeType.includes('FAQPage')) ? 1 : 0;
    return selfCount + (record['@graph'] ? countFaqPageTypes(record['@graph']) : 0);
  }
  return 0;
}

function hasFaqPageType(node: unknown): boolean {
  return countFaqPageTypes(node) > 0;
}

export function auditHtmlDocument(html: string, routePath: string): SeoAuditResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (html.includes('body>sources')) {
    errors.push(`${routePath}: leaked "body>sources" template metadata found in HTML`);
  }

  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitleText = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const titleText = rawTitleText.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const isLandingRoute = /^\/(?:zh\/)?landing(?:\/|$)/i.test(routePath);
  if (titleText && !isLandingRoute && titleText.length > 60) {
    warnings.push(`${routePath}: <title> is ${titleText.length} chars (>60)`);
  }

  const descMatch = html.match(/<meta\s+[^>]*name=["']description["'][^>]*>/i);
  const descContentMatch = descMatch?.[0].match(/content=["']([^"']*)["']/i);
  const description = descContentMatch?.[1]?.trim() ?? '';
  if (!description) {
    errors.push(`${routePath}: missing or empty <meta name="description">`);
  } else if (description.endsWith('...') || description.endsWith('…')) {
    warnings.push(`${routePath}: meta description ends with ellipsis — rewrite as a complete sentence`);
  } else if (description.length > 165) {
    warnings.push(`${routePath}: meta description is ${description.length} chars (>165)`);
  }

  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  const bodyHtml = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const headings = [...bodyHtml.matchAll(/<h([1-6])\b[^>]*>/gi)].map((m) => Number(m[1]));
  const h1Count = headings.filter((lvl) => lvl === 1).length;
  if (h1Count === 0) {
    errors.push(`${routePath}: missing <h1> in body`);
  } else if (h1Count > 1) {
    errors.push(`${routePath}: found ${h1Count} <h1> tags (expected exactly 1)`);
  }

  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i] - headings[i - 1] > 1) {
      errors.push(`${routePath}: heading level skip h${headings[i - 1]} -> h${headings[i]}`);
    }
  }

  const imgTags = bodyHtml.match(/<img\b[^>]*>/gi) ?? [];
  let missingAltCount = 0;
  for (const tag of imgTags) {
    if (!/\balt\s*=/i.test(tag)) missingAltCount += 1;
  }
  if (missingAltCount > 0) {
    errors.push(`${routePath}: ${missingAltCount} <img> tag(s) missing alt attribute`);
  }

  const jsonLdMatches = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const parsedJsonLd: unknown[] = [];
  for (const m of jsonLdMatches) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      parsedJsonLd.push(JSON.parse(raw));
    } catch (err) {
      errors.push(`${routePath}: invalid JSON-LD block (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  const faqPageCount = countFaqPageTypes(parsedJsonLd);
  const isFaqRoute = /(?:^|\/)faq(?:\/index\.html|\/)?$/i.test(routePath);
  if (faqPageCount > 1) {
    errors.push(`${routePath}: duplicate FAQPage JSON-LD blocks (${faqPageCount} found, expected at most 1)`);
  }
  if (isFaqRoute && /<details\b/i.test(bodyHtml) && !hasFaqPageType(parsedJsonLd)) {
    errors.push(`${routePath}: FAQ page renders <details> items but lacks FAQPage JSON-LD`);
  }

  if (/Browse\s+[^<]{1,40}\s+guides and reference entries\./i.test(bodyHtml)) {
    errors.push(`${routePath}: leaked generic category placeholder copy ("Browse ... guides and reference entries.") — populate home.start.cards`);
  }

  if (routePath === '/') {
    const heroPrimaryHref = bodyHtml.match(/<a\b(?=[^>]*data-home-slot=["']hero_primary["'])[^>]*href=["']([^"']+)["']/i)?.[1];
    if (heroPrimaryHref && /^https?:\/\//i.test(heroPrimaryHref)) {
      warnings.push(`${routePath}: hero primary CTA points externally (${heroPrimaryHref}) instead of an internal hub/guide`);
    }
    const heroSecondaryHref = bodyHtml.match(/<a\b(?=[^>]*data-home-slot=["']hero_secondary["'])[^>]*href=["']([^"']+)["']/i)?.[1];
    if (heroSecondaryHref && /^https?:\/\//i.test(heroSecondaryHref)) {
      warnings.push(`${routePath}: hero secondary CTA points externally (${heroSecondaryHref}) instead of an internal page`);
    }
    const homeWords = bodyHtml
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean).length;
    if (homeWords < 450) {
      warnings.push(`${routePath}: homepage body has only ${homeWords} words (<450) — add editorial overview and FAQ content`);
    }
  }

  return { errors, warnings };
}

export function auditDistDirectory(distDir: string): SeoAuditResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!fs.existsSync(distDir)) {
    errors.push(`dist directory not found: ${distDir}`);
    return { errors, warnings };
  }
  const htmlFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (entry.name.endsWith('.html')) htmlFiles.push(fullPath);
    }
  };
  walk(distDir);
  for (const filePath of htmlFiles) {
    const rel = path.relative(distDir, filePath).split(path.sep).join('/');
    if (rel === '404.html' || rel.startsWith('landing/') || rel.startsWith('zh/landing/')) continue;
    const routePath = rel === 'index.html' ? '/' : `/${rel.replace(/index\.html$/, '')}`;
    const result = auditHtmlDocument(fs.readFileSync(filePath, 'utf8'), routePath);
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }
  return { errors, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const distDir = path.resolve(process.cwd(), process.argv[2] ?? 'dist');
  const { errors, warnings } = auditDistDirectory(distDir);
  for (const w of warnings) console.warn(`⚠️  ${w}`);
  for (const e of errors) console.error(`❌ ${e}`);
  if (errors.length === 0) {
    console.log(`✅ SEO HTML gates passed (${warnings.length} warning${warnings.length === 1 ? '' : 's'}).`);
    process.exit(0);
  }
  console.error(`❌ SEO HTML gates failed with ${errors.length} error(s).`);
  process.exit(1);
}
