import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { importProject, syncSearchIndex } from './import.mjs';
import { runLaunchPipeline, syncRedirects } from './launch.mjs';
import { projectRoot, sha256 } from './project.mjs';

export const ASTRO_LEGACY_SITEMAP_REDIRECTS = [
  { from: '/sitemap-index.xml', to: '/sitemap.xml' },
  { from: '/sitemap-0.xml', to: '/sitemap.xml' },
];

export async function ensureSiteExists(client, project, site, {
  create = false,
  migrate = false,
  newSiteConfirmed = false,
} = {}) {
  try {
    const existing = await client.call('get_site', { site });
    return existing?.site || existing;
  } catch (error) {
    if (error?.code !== 'not_found' || !create) throw error;
    const created = await client.call('create_site', {
      domain: site,
      name: project.site.name,
      locale: project.site.locale,
      type: project.site.type,
      brief: project.site.brief,
      ...(migrate ? { migrate: true } : {}),
      ...(newSiteConfirmed ? { new_site_confirmed: true } : {}),
    });
    return created?.site || created;
  }
}

function mergeRedirects(baseList, customList) {
  const byFrom = new Map();
  for (const item of [...baseList, ...customList]) {
    if (!item?.from || !item?.to) continue;
    byFrom.set(item.from, { from: item.from, to: item.to });
  }
  return [...byFrom.values()];
}

export async function shipProject(project, client, site, options = {}) {
  const {
    apply = false,
    status,
    create = false,
    migrate = false,
    newSiteConfirmed = false,
    concurrency = 6,
    fast = false,
    pureEngine = false,
    allowChunking = false,
    distDir,
    legacyUrls = [],
    redirects = [],
    includeLegacySitemapRedirects = migrate,
    deployAssetsFn,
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
    acceptedWarnings,
    stateDirectory = path.join(projectRoot, '.gefei/state'),
  } = options;

  const effectiveAcceptedWarnings = acceptedWarnings ?? (pureEngine ? [] : ['design_unstyled']);

  let remote;
  try {
    remote = await ensureSiteExists(client, project, site, {
      create: Boolean(apply && create),
      migrate,
      newSiteConfirmed,
    });
  } catch (error) {
    if (!apply && create && error?.code === 'not_found') {
      return {
        apply: false,
        pureEngine: Boolean(pureEngine),
        site: { domain: site, wouldCreate: true },
        imported: null,
        assetsDeployed: { skipped: true, reason: 'dry_run' },
        redirects: null,
        launch: null,
      };
    }
    throw error;
  }

  const siteId = remote?.id || remote?.site_id || site;
  const deferSearchIndex = Boolean(apply && pureEngine && publish);
  const imported = await importProject(project, client, siteId, {
    write: Boolean(apply),
    status: apply ? status : undefined,
    defaultStatus: apply ? 'ready' : 'draft',
    concurrency,
    fast,
    pureEngine,
    allowChunking,
    deferSearchIndex,
    ...(distDir ? { distDir } : {}),
    stateDirectory,
  });

  let assetsDeployed;
  if (pureEngine) {
    assetsDeployed = { skipped: true, reason: 'pure_engine_mode' };
  } else if (!apply) {
    assetsDeployed = { skipped: true, reason: 'dry_run' };
  } else if (typeof deployAssetsFn !== 'function') {
    assetsDeployed = { skipped: true, reason: 'no_deploy_handler' };
  } else {
    const identity = sha256(`${client.endpoint.origin}${client.endpoint.pathname}/${siteId}`);
    const stateFile = path.join(stateDirectory, `${identity}.json`);
    let state = {};
    try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (project.assetsSha256 && state.deployedAssetsSha256 === project.assetsSha256) {
      assetsDeployed = { skipped: true, reason: 'assets_unchanged', assetsSha256: project.assetsSha256 };
    } else {
      const receipt = await deployAssetsFn({ siteId, domain: remote?.domain || site });
      state.deployedAssetsSha256 = project.assetsSha256;
      await mkdir(stateDirectory, { recursive: true });
      const tmpFile = `${stateFile}.tmp`;
      await writeFile(tmpFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
      await rename(tmpFile, stateFile);
      assetsDeployed = { skipped: false, assetsSha256: project.assetsSha256, receipt };
    }
  }

  const mergedRedirects = mergeRedirects(
    includeLegacySitemapRedirects ? ASTRO_LEGACY_SITEMAP_REDIRECTS : [],
    redirects,
  );
  let redirectsResult = null;
  if (legacyUrls.length > 0 || (apply && mergedRedirects.length > 0)) {
    redirectsResult = await syncRedirects(client, siteId, {
      urls: legacyUrls,
      redirects: mergedRedirects,
      write: Boolean(apply && mergedRedirects.length > 0),
    });
  }

  const launch = await runLaunchPipeline(client, siteId, {
    apply: Boolean(apply),
    pointDns,
    bindDomain,
    pvuv,
    skipDefaultFunnel,
    emailTo,
    emailLocal,
    inbox,
    mediaSync: Boolean(mediaSync || pureEngine),
    publish,
    publishNote,
    indexNow,
    acceptedWarnings: effectiveAcceptedWarnings,
  });

  let searchIndex = null;
  if (deferSearchIndex && launch?.published) {
    searchIndex = await syncSearchIndex(project, client, siteId, { stateDirectory });
    if (imported?.pureEngineSummary) {
      imported.pureEngineSummary.searchIndexUploaded = searchIndex.uploaded;
      imported.pureEngineSummary.searchIndexCount = searchIndex.count;
      delete imported.pureEngineSummary.searchIndexDeferred;
    }
  }

  return {
    apply: Boolean(apply),
    pureEngine: Boolean(pureEngine),
    site: { id: siteId, domain: remote?.domain || site },
    imported,
    assetsDeployed,
    redirects: redirectsResult,
    launch,
    ...(searchIndex ? { searchIndex } : {}),
  };
}
