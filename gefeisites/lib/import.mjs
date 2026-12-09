import path from 'node:path';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { projectRoot, sha256 } from './project.mjs';

function substitute(value, mapping) {
  if (typeof value === 'string') {
    let result = value;
    for (const [from, to] of Object.entries(mapping)) result = result.replaceAll(from, to);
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

function matchesPage(current, desired) {
  return current && Object.entries(desired).every(([key, value]) => key === 'content'
    ? Object.entries(value).every(([field, expected]) => isDeepStrictEqual(current.content?.[field], expected))
    : isDeepStrictEqual(current[key], value));
}

export async function importProject(project, client, site, {
  write = false, status, stateDirectory = path.join(projectRoot, '.gefei/state'), onProgress = () => {},
} = {}) {
  if (status !== undefined && !['draft', 'ready', 'off'].includes(status)) throw new Error('Import status must be draft, ready or off');
  const current = await client.call('get_site', { site });
  const remote = current.site || current;
  const siteId = remote.id;
  if (!siteId || !remote.domain) throw new Error('get_site returned no site identity');
  // Bind to the immutable site ID after resolving a domain once.
  site = siteId;
  const identity = sha256(`${client.endpoint.origin}${client.endpoint.pathname}/${siteId}`);
  const stateFile = path.join(stateDirectory, `${identity}.json`);
  let state = { assets: {}, theme: {}, pages: {} };
  try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const saveState = async () => {
    await mkdir(stateDirectory, { recursive: true });
    const temporary = `${stateFile}.tmp`;
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n');
    await rename(temporary, stateFile);
  };
  const themeVersions = {};
  const pageVersions = {};
  const remoteThemes = {};
  const remotePages = {};
  const savedMapping = Object.fromEntries(project.assets
    .filter((asset) => state.assets[asset.path]?.sha256 === asset.sha256)
    .map((asset) => [asset.path, state.assets[asset.path].url]));
  for (const name of Object.keys(project.theme)) {
    const latest = await readOptional(client, 'theme_read', { site, path: name });
    const file = latest?.file || latest;
    const sha = file?.sha;
    remoteThemes[name] = file;
    if (latest && !sha) throw new Error(`theme_read returned no revision for ${name}`);
    if (state.theme[name] && state.theme[name] !== sha && file?.content !== substitute(project.theme[name], savedMapping)) throw new Error(`Remote theme changed since the last import ${name}. Read and merge that version before importing again.`);
    themeVersions[name] = sha || 'new';
  }
  for (const page of project.pages) {
    const latest = await readOptional(client, 'page_read', { site, path: page.path });
    remotePages[page.path] = latest?.page || latest;
    const revision = (latest?.page || latest)?.updated_at;
    if (latest && !Number.isFinite(revision)) throw new Error(`page_read returned no revision for ${page.path}`);
    const { source, ...expected } = substitute(page, savedMapping);
    const sameContent = matchesPage(remotePages[page.path], expected);
    if (state.pages[page.path] && state.pages[page.path] !== revision && !sameContent) throw new Error(`Remote page changed since the last import ${page.path}. Read and merge that version before importing again.`);
    pageVersions[page.path] = revision || 0;
  }
  const plan = { target: { id: siteId, domain: remote.domain }, write, theme: Object.keys(project.theme), pages: project.pages.map((page) => page.path), assets: project.assets.length };
  if (!write) return plan;

  onProgress('Uploading assets');
  const mapping = {};
  let upload;
  for (const asset of project.assets) {
    const saved = state.assets[asset.path];
    if (saved?.sha256 === asset.sha256) { mapping[asset.path] = saved.url; continue; }
    upload ||= await client.call('asset_upload_url', { site, note: 'Game wiki template artwork' });
    const uploadUrl = new URL(upload.upload_url || upload.url);
    if (uploadUrl.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(uploadUrl.hostname)) throw new Error('Asset upload URL must use HTTPS');
    uploadUrl.searchParams.set('name', path.basename(asset.path));
    uploadUrl.searchParams.set('note', asset.note);
    const response = await fetch(uploadUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), body: await readFile(asset.absoluteFile) });
    if (!response.ok) throw new Error(`Asset upload failed HTTP ${response.status}`);
    const result = await response.json();
    if (result.error || !result.url?.startsWith('/_a/')) throw new Error(`Asset upload returned no asset path for ${asset.file}`);
    mapping[asset.path] = result.url;
    state.assets[asset.path] = { sha256: asset.sha256, url: result.url };
    await saveState();
  }
  const brand = project.assets.find((asset) => asset.brand);
  if (brand && state.brand !== mapping[brand.path]) {
    await client.call('brand_set', { site, icon_asset: mapping[brand.path] });
    state.brand = mapping[brand.path];
    await saveState();
  }

  const settings = substitute(project.site.settings, mapping);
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
  for (const [name, content] of Object.entries(project.theme)) {
    const desired = substitute(content, mapping);
    if (remoteThemes[name]?.content === desired) {
      state.theme[name] = themeVersions[name];
      await saveState();
      continue;
    }
    const result = await client.call('theme_put', { site, path: name, content: desired, base_sha: themeVersions[name] });
    const latest = result.sha ? result : await client.call('theme_read', { site, path: name });
    state.theme[name] = (latest.file || latest).sha;
    if (!state.theme[name]) throw new Error(`Theme revision missing after writing ${name}`);
    await saveState();
  }
  onProgress('Writing draft pages');
  for (const page of project.pages) {
    const { source, ...pageData } = substitute(page, mapping);
    const currentPage = remotePages[page.path];
    // Content imports preserve the owner's readiness and scheduling decisions.
    const content = { ...currentPage?.content, ...pageData.content };
    const args = { ...pageData, content, site, status: status || currentPage?.status || 'draft', base_updated_at: pageVersions[page.path] };
    const samePage = matchesPage(currentPage, pageData);
    if (samePage && (!status || status === currentPage.status)) {
      state.pages[page.path] = pageVersions[page.path];
      await saveState();
      continue;
    }
    await client.call('page_upsert', args);
    const latest = await client.call('page_read', { site, path: page.path });
    state.pages[page.path] = (latest.page || latest).updated_at;
    if (!Number.isFinite(state.pages[page.path])) throw new Error(`Page revision missing after writing ${page.path}`);
    await saveState();
  }
  return { ...plan, draftWritten: true };
}
