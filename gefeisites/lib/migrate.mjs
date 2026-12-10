import path from 'node:path';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { projectRoot } from './project.mjs';

function assertInside(rootDir, targetPath) {
  const root = path.resolve(rootDir);
  const resolved = path.resolve(targetPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Unsafe target path outside project root: ${targetPath}`);
  }
  return resolved;
}

export function deepMerge(base, incoming) {
  if (Array.isArray(incoming)) return structuredClone(incoming);
  if (incoming && typeof incoming === 'object') {
    const out = base && typeof base === 'object' && !Array.isArray(base) ? structuredClone(base) : {};
    for (const [key, value] of Object.entries(incoming)) {
      if (value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
        out[key] = deepMerge(out[key], value);
      } else {
        out[key] = structuredClone(value);
      }
    }
    return out;
  }
  return incoming;
}

function normalizeHomepageUrl(domain) {
  const raw = String(domain || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^www\./i, '')}`;
}

export async function migrateLegacySite({
  fromDir,
  targetDir = projectRoot,
  domain,
  name,
  repoUrl,
  dryRun = false,
  keepInteractiveShowcase = false,
} = {}) {
  if (!fromDir) throw new Error('Pass --from <legacy-repo-dir>');
  const legacyRoot = path.resolve(fromDir);
  const targetRoot = path.resolve(targetDir);
  if (!existsSync(legacyRoot)) throw new Error(`Legacy directory not found: ${legacyRoot}`);

  const legacyWiki = path.join(legacyRoot, 'src/content/wiki');
  const legacySiteTs = path.join(legacyRoot, 'src/config/site.ts');
  if (!existsSync(legacyWiki) && !existsSync(legacySiteTs)) {
    throw new Error(`Legacy directory must contain src/content/wiki or src/config/site.ts: ${legacyRoot}`);
  }

  const copiedConfigs = [];
  for (const filename of ['site.ts', 'navigation.ts', 'ui.ts', 'routing.ts']) {
    const srcFile = path.join(legacyRoot, 'src/config', filename);
    if (!existsSync(srcFile)) continue;
    const destFile = assertInside(targetRoot, path.join(targetRoot, 'src/config', filename));
    if (!dryRun) {
      await mkdir(path.dirname(destFile), { recursive: true });
      await cp(srcFile, destFile, { force: true });
    }
    copiedConfigs.push(`src/config/${filename}`);
  }

  let replacedContent = false;
  if (existsSync(legacyWiki)) {
    const destWiki = assertInside(targetRoot, path.join(targetRoot, 'src/content/wiki'));
    if (!dryRun) {
      await rm(destWiki, { recursive: true, force: true });
      await mkdir(path.dirname(destWiki), { recursive: true });
      await cp(legacyWiki, destWiki, { recursive: true, force: true });
    }
    replacedContent = true;
  }

  const copiedAssets = [];
  for (const rel of ['src/assets/articles', 'public']) {
    const srcAssetDir = path.join(legacyRoot, rel);
    if (!existsSync(srcAssetDir)) continue;
    const destAssetDir = assertInside(targetRoot, path.join(targetRoot, rel));
    if (!dryRun) {
      await mkdir(destAssetDir, { recursive: true });
      await cp(srcAssetDir, destAssetDir, { recursive: true, force: true });
    }
    copiedAssets.push(rel);
  }

  const mergedLocales = [];
  const legacyLocalesDir = path.join(legacyRoot, 'src/locales');
  if (existsSync(legacyLocalesDir)) {
    const entries = await readdir(legacyLocalesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const srcLocalePath = path.join(legacyLocalesDir, entry.name);
      const destLocalePath = assertInside(targetRoot, path.join(targetRoot, 'src/locales', entry.name));
      const legacyJson = JSON.parse(await readFile(srcLocalePath, 'utf8'));
      const baseJson = existsSync(destLocalePath) ? JSON.parse(await readFile(destLocalePath, 'utf8')) : {};
      const merged = deepMerge(baseJson, legacyJson);
      const legacyExplicitShowcase = legacyJson?.home?.interactiveShowcase?.enabled === true;
      if (!keepInteractiveShowcase && !legacyExplicitShowcase && merged?.home?.interactiveShowcase && typeof merged.home.interactiveShowcase === 'object') {
        merged.home.interactiveShowcase.enabled = false;
      }
      if (!dryRun) {
        await mkdir(path.dirname(destLocalePath), { recursive: true });
        await writeFile(destLocalePath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
      }
      mergedLocales.push(`src/locales/${entry.name}`);
    }
  }

  let updatedPackageJson = false;
  if (domain || name || repoUrl) {
    const pkgPath = assertInside(targetRoot, path.join(targetRoot, 'package.json'));
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
      if (name) pkg.name = String(name).trim();
      if (domain) pkg.homepage = normalizeHomepageUrl(domain);
      if (repoUrl) {
        pkg.repository = typeof pkg.repository === 'object' && pkg.repository ? { ...pkg.repository, url: String(repoUrl).trim() } : { type: 'git', url: String(repoUrl).trim() };
      }
      if (!dryRun) {
        await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
      }
      updatedPackageJson = true;
    }
  }

  return {
    dryRun,
    fromDir: legacyRoot,
    targetDir: targetRoot,
    copiedConfigs,
    replacedContent,
    copiedAssets,
    mergedLocales,
    updatedPackageJson,
  };
}
