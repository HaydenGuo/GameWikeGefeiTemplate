export const DEFAULT_WIKI_FUNNEL = {
  name: 'Wiki engagement: Home -> Navigation -> Deep Read',
  steps: [
    { type: 'page', value: '/', label: 'Homepage' },
    { type: 'event', value: 'homepage_nav_click', label: 'Homepage Click' },
    { type: 'event', value: 'wiki_deep_read', label: 'Article Deep Read' },
  ],
};

export async function ensureDefaultWikiFunnel(client, site, funnel = DEFAULT_WIKI_FUNNEL) {
  return client.call('pvuv_funnel_save', {
    site,
    name: funnel.name,
    steps: funnel.steps,
  });
}

function chunk(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

export const CRITICAL_PUBLISH_WARNINGS = new Set([
  'dead_link',
  'broken_link',
  'dataset_gf_camel',
  'similar_theme',
  'similar_copy',
]);

export async function runEngineCheck(client, site, {
  maxAttempts = 12,
  acceptedWarnings = ['design_unstyled'],
} = {}) {
  const acceptedSet = new Set(acceptedWarnings);
  let attempts = 0;
  let result = null;
  for (let i = 0; i < maxAttempts; i++) {
    attempts++;
    result = await client.call('check', { site });
    if (result?.done) break;
  }
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  const errors = findings.filter((item) => item?.level === 'error');
  const accepted = findings.filter((item) => item?.level !== 'error' && acceptedSet.has(item?.code));
  const actionableWarnings = findings.filter((item) => item?.level !== 'error' && !acceptedSet.has(item?.code));
  const blockingWarnings = actionableWarnings.filter((item) => CRITICAL_PUBLISH_WARNINGS.has(item?.code));
  const errorCount = errors.length || Number(result?.errors || 0);
  return {
    done: Boolean(result?.done),
    attempts,
    checked: result?.checked ?? 0,
    total: result?.total ?? 0,
    ok: Boolean(result?.done) && errorCount === 0 && blockingWarnings.length === 0,
    errors,
    blockingWarnings,
    actionableWarnings,
    acceptedWarnings: accepted,
    raw: result,
  };
}

export async function syncRedirects(client, site, {
  urls = [],
  redirects = [],
  write = false,
} = {}) {
  const problems = [];
  for (const batch of chunk(urls, 2000)) {
    const result = await client.call('redirect_check', { site, urls: batch, only_problems: true });
    if (Array.isArray(result?.problems)) problems.push(...result.problems);
    else if (Array.isArray(result?.missing)) problems.push(...result.missing);
    else if (Array.isArray(result?.items)) problems.push(...result.items);
    else if (result) problems.push(result);
  }
  const appliedRedirects = [];
  if (write && redirects.length > 0) {
    for (const batch of chunk(redirects, 500)) {
      const result = await client.call('redirect_put', { site, redirects: batch });
      appliedRedirects.push(result);
    }
  }
  return {
    checkedCount: urls.length,
    problems,
    write: Boolean(write),
    appliedRedirects,
  };
}

export async function runLaunchPipeline(client, site, options = {}) {
  const {
    apply = false,
    pointDns = false,
    bindDomain = false,
    pvuv = false,
    skipDefaultFunnel = false,
    emailTo,
    emailLocal = 'contact',
    inbox = false,
    mediaSync = false,
    publish = false,
    publishNote,
    indexNow = false,
    acceptedWarnings = ['design_unstyled'],
  } = options;

  const siteResponse = await client.call('get_site', { site });
  const remote = siteResponse?.site || siteResponse;
  const siteId = remote?.id;
  if (!siteId) throw new Error('get_site returned no site identity');
  const isMigrating = remote?.settings?.migration?.state === 'building';

  const steps = {};
  if (apply) {
    if (pointDns) steps.domain_point_to_cloudflare = await client.call('domain_point_to_cloudflare', { site: siteId });
    if (bindDomain) steps.domain_bind = await client.call('domain_bind', { site: siteId });
    if (pvuv) {
      steps.pvuv_connect = await client.call('pvuv_connect', { site: siteId });
      if (!skipDefaultFunnel) {
        steps.pvuv_funnel = await ensureDefaultWikiFunnel(client, siteId);
      }
    }
    if (emailTo) {
      steps.email_routing = await client.call('email_routing', {
        site: siteId,
        action: 'setup',
        to: emailTo,
        local: emailLocal,
      });
    }
    if (inbox) {
      steps.inbox_setup = await client.call('inbox_setup', {
        site: siteId,
        action: 'on',
        ...(emailTo ? { cc_to: emailTo } : {}),
      });
    }
    if (mediaSync) steps.media_sync = await client.call('media_sync', { site: siteId, action: 'sync' });
  }

  let aiCrawlers;
  try {
    aiCrawlers = await client.call('ai_crawlers', { site: siteId });
  } catch (error) {
    if (error?.code === 'no_zone' || isMigrating) {
      aiCrawlers = { skipped: true, reason: error?.code || 'no_zone', message: error?.message };
    } else {
      throw error;
    }
  }
  const check = await runEngineCheck(client, siteId, { acceptedWarnings });
  const checklist = await client.call('launch_checklist', { site: siteId });

  let published = null;
  let indexNowResult = null;
  if (apply && publish) {
    if (!check.done) throw new Error('Refusing to publish: engine check did not finish');
    if (check.errors.length > 0 || Number(check.raw?.errors || 0) > 0) {
      throw new Error(`Refusing to publish: engine check reported ${check.errors.length || check.raw?.errors} error(s)`);
    }
    if (check.blockingWarnings?.length > 0) {
      const codes = [...new Set(check.blockingWarnings.map((item) => item.code))].join(', ');
      throw new Error(`Refusing to publish: engine check reported critical warning(s): ${codes}`);
    }
    published = await client.call('publish', {
      site: siteId,
      ...(publishNote ? { note: publishNote } : {}),
      ...(isMigrating ? { skip_indexnow: true } : {}),
    });
    if (indexNow) {
      if (isMigrating) {
        indexNowResult = { skipped: true, reason: 'migration_building' };
      } else {
        indexNowResult = await client.call('indexnow_submit', { site: siteId });
      }
    }
  }

  return {
    site: { id: siteId, domain: remote.domain, domain_ready: remote.domain_ready },
    apply: Boolean(apply),
    steps,
    aiCrawlers,
    check,
    checklist,
    published,
    indexNow: indexNowResult,
  };
}
