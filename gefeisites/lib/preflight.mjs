import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

function decodeXml(value = '') {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function normalizeDomain(domain) {
  const normalized = String(domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./i, '')
    .toLowerCase();
  if (!normalized || !normalized.includes('.')) {
    throw new Error('Pass a valid domain, for example game.example.com');
  }
  return normalized;
}

export async function queryDnsOverHttps(domain, type, fetcher = fetch) {
  const url = `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=${encodeURIComponent(type)}`;
  try {
    const response = await fetcher(url, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { type, status: response.status, answers: [], error: `DoH HTTP ${response.status}` };
    }
    const data = await response.json();
    const answers = Array.isArray(data?.Answer)
      ? data.Answer.map((entry) => entry?.data).filter(Boolean)
      : [];
    return { type, status: data?.Status ?? 0, answers };
  } catch (error) {
    return { type, status: -1, answers: [], error: error?.message || 'DoH request failed' };
  }
}

export function extractSitemapUrls(xml = '') {
  const sitemaps = [...xml.matchAll(/<sitemap\b[^>]*>[\s\S]*?<loc>\s*([^<]+?)\s*<\/loc>[\s\S]*?<\/sitemap>/gi)]
    .map((match) => decodeXml(match[1].trim()));
  const urls = [...xml.matchAll(/<url\b[^>]*>[\s\S]*?<loc>\s*([^<]+?)\s*<\/loc>[\s\S]*?<\/url>/gi)]
    .map((match) => decodeXml(match[1].trim()));
  if (sitemaps.length === 0 && urls.length === 0) {
    const fallback = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)]
      .map((match) => decodeXml(match[1].trim()));
    return { sitemaps: [], urls: fallback };
  }
  return { sitemaps, urls };
}

export async function fetchLegacySitemapUrls(domain, fetcher = fetch, { maxFiles = 10, maxUrls = 2000 } = {}) {
  const host = normalizeDomain(domain);
  const queue = [`https://${host}/sitemap-index.xml`, `https://${host}/sitemap.xml`];
  const visited = new Set();
  const collected = new Set();
  let filesChecked = 0;

  while (queue.length > 0 && filesChecked < maxFiles && collected.size < maxUrls) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    filesChecked++;
    try {
      const response = await fetcher(current, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) continue;
      const xml = await response.text();
      const { sitemaps, urls } = extractSitemapUrls(xml);
      for (const child of sitemaps) {
        if (!visited.has(child)) queue.push(child);
      }
      for (const entry of urls) {
        collected.add(entry);
        if (collected.size >= maxUrls) break;
      }
    } catch {
      /* ignore unreachable candidate sitemap */
    }
  }
  return [...collected].slice(0, maxUrls);
}

async function findSpaceshipDomain(client, normalized) {
  const PAGE_SIZE = 100;
  const MAX_PAGES = 5;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const skip = page * PAGE_SIZE;
      const list = await client.call('spaceship_domains', { take: PAGE_SIZE, ...(skip ? { skip } : {}) });
      if (list?.configured === false) {
        return { configured: false, match: null };
      }
      const entries = Array.isArray(list?.domains) ? list.domains : Array.isArray(list) ? list : [];
      const match = entries.find((item) => {
        const name = String(item?.domain || item?.name || '').toLowerCase();
        return name === normalized;
      });
      if (match) return { configured: true, match };
      if (entries.length < PAGE_SIZE) break;
    }
    return { configured: true, match: null };
  } catch {
    return { configured: null, match: null };
  }
}

export async function runPreflight(client, domain, {
  migrate = false,
  fetchSitemap = migrate,
  outUrlsFile,
  fetcher = fetch,
} = {}) {
  const normalized = normalizeDomain(domain);
  const [ds, ns, a, cname, domainWhere, spaceshipLookup, migrationAssess, legacyUrls] = await Promise.all([
    queryDnsOverHttps(normalized, 'DS', fetcher),
    queryDnsOverHttps(normalized, 'NS', fetcher),
    queryDnsOverHttps(normalized, 'A', fetcher),
    queryDnsOverHttps(normalized, 'CNAME', fetcher),
    client.call('domain_where', { domain: normalized }).catch((error) => ({
      error: error?.message || 'domain_where failed',
    })),
    findSpaceshipDomain(client, normalized),
    migrate
      ? client.call('migration_assess', { domain: normalized }).catch((error) => ({
        error: error?.message || 'migration_assess failed',
      }))
      : Promise.resolve(null),
    migrate && fetchSitemap
      ? fetchLegacySitemapUrls(normalized, fetcher)
      : Promise.resolve([]),
  ]);

  const spaceshipDomain = spaceshipLookup.match;
  if (outUrlsFile && legacyUrls.length > 0) {
    const target = path.resolve(outUrlsFile);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, legacyUrls.join('\n') + '\n', 'utf8');
  }

  const blockers = [];
  const ownerActions = [];

  if (ds.answers.length > 0) {
    blockers.push({ code: 'dnssec_ds_present', records: ds.answers });
    ownerActions.push('Remove existing DNSSEC DS record at your registrar before switching nameservers to Cloudflare.');
  }

  const nsOnCloudflare = ns.answers.some((item) => item.toLowerCase().includes('cloudflare.com'));
  const cloudflarePreOnboardingRequired = Boolean(migrate && !domainWhere?.zone && !nsOnCloudflare);
  if ((ns.answers.length > 0 && !nsOnCloudflare) || spaceshipDomain?.on_cloudflare === false) {
    blockers.push({
      code: 'domain_not_on_cloudflare',
      nameservers: ns.answers,
      spaceshipOnCloudflare: spaceshipDomain?.on_cloudflare ?? null,
    });
    ownerActions.push(
      cloudflarePreOnboardingRequired
        ? 'Before clicking Switch to Engine (/cutover), add this domain to the same Cloudflare account (preserving existing A/TXT records), disable DNSSEC at your registrar, and switch NS to Cloudflare until Active.'
        : 'Switch domain nameservers to Cloudflare (or run domain_point_to_cloudflare if managed in Spaceship).',
    );
  }

  const domainNote = String(domainWhere?.site?.domain?.note || domainWhere?.note || '');
  if (/worker|route|路由/i.test(domainNote) || domainWhere?.worker_route) {
    blockers.push({ code: 'whole_host_worker_route_conflict', note: domainNote || domainWhere?.worker_route });
    ownerActions.push('Remove or narrow any existing whole-host Cloudflare Worker route before binding custom domain.');
  }

  if (Array.isArray(migrationAssess?.ask)) {
    for (const question of migrationAssess.ask) {
      ownerActions.push(typeof question === 'string' ? question : JSON.stringify(question));
    }
  }

  return {
    domain: normalized,
    dns: { ds, ns, a, cname },
    domainWhere,
    spaceshipConfigured: spaceshipLookup.configured,
    spaceshipDomain,
    cloudflarePreOnboardingRequired,
    migrationAssess,
    legacyUrlsCount: legacyUrls.length,
    legacyUrlsSample: legacyUrls.slice(0, 10),
    outUrlsFile: outUrlsFile && legacyUrls.length > 0 ? path.resolve(outUrlsFile) : null,
    blockers,
    ownerActions,
  };
}
