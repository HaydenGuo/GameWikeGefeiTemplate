import path from 'node:path';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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

async function listFilesRecursive(rootDir, baseDir = rootDir) {
  if (!existsSync(rootDir)) return [];
  const entries = await readdir(rootDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(fullPath, baseDir)));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath).replaceAll('\\', '/'));
    }
  }
  return files;
}

function resolveImportCandidate(basePath, extraExisting = new Set()) {
  const suffixes = ['', '.astro', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.astro'];
  for (const suffix of suffixes) {
    const candidate = path.resolve(basePath + suffix);
    if (existsSync(candidate) || extraExisting.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function collectTextUnder(dirPath) {
  const files = await listFilesRecursive(dirPath);
  const chunks = [];
  for (const rel of files) {
    if (!/\.(?:mdx?|astro|ts|tsx|js|jsx|json)$/i.test(rel)) continue;
    chunks.push(await readFile(path.join(dirPath, rel), 'utf8'));
  }
  return chunks.join('\n');
}

async function validateMigratedImports({ contentDir, srcDir, extraExisting = new Set() }) {
  const files = (await listFilesRecursive(contentDir)).filter((rel) => /\.(?:md|mdx)$/i.test(rel));
  const missing = [];
  let validatedImportsCount = 0;

  for (const rel of files) {
    const filePath = path.join(contentDir, rel);
    const body = await readFile(filePath, 'utf8');
    for (const match of body.matchAll(/(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g)) {
      const spec = match[1];
      if (!spec.startsWith('~/') && !spec.startsWith('./') && !spec.startsWith('../')) continue;
      validatedImportsCount++;
      const base = spec.startsWith('~/')
        ? path.join(srcDir, spec.slice(2))
        : path.resolve(path.dirname(filePath), spec);
      if (!resolveImportCandidate(base, extraExisting)) {
        missing.push(`${rel} -> ${spec}`);
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing component/module imports referenced by migrated content: ${missing.join('; ')}`);
  }
  return validatedImportsCount;
}

export async function migrateLegacySite({
  fromDir,
  targetDir = projectRoot,
  domain,
  name,
  repoUrl,
  dryRun = false,
  keepInteractiveShowcase = false,
  pruneDemo = true,
  linkModules,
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
      if (filename === 'navigation.ts') {
        const navText = await readFile(srcFile, 'utf8');
        const normalizedNav = navText.replaceAll('@hb-game-wiki/template/lib/navigation-mode', '~/lib/navigation-mode');
        await writeFile(destFile, normalizedNav, 'utf8');
      } else {
        await cp(srcFile, destFile, { force: true });
      }
    }
    copiedConfigs.push(`src/config/${filename}`);
  }

  // Sync legacy components that do not exist in the target template (e.g. custom MDX widgets).
  const copiedComponents = [];
  const virtualTargetFiles = new Set();
  for (const relBase of ['src/components', 'src/content/components']) {
    const legacyComponentsDir = path.join(legacyRoot, relBase);
    if (!existsSync(legacyComponentsDir)) continue;
    const legacyComponentFiles = await listFilesRecursive(legacyComponentsDir);
    for (const rel of legacyComponentFiles) {
      const destFile = assertInside(targetRoot, path.join(targetRoot, relBase, rel));
      if (existsSync(destFile)) continue;
      if (!dryRun) {
        await mkdir(path.dirname(destFile), { recursive: true });
        await cp(path.join(legacyComponentsDir, rel), destFile, { force: true });
      } else {
        virtualTargetFiles.add(path.resolve(destFile));
      }
      copiedComponents.push(`${relBase}/${rel}`);
    }
  }

  let replacedContent = false;
  const destWiki = assertInside(targetRoot, path.join(targetRoot, 'src/content/wiki'));
  if (existsSync(legacyWiki)) {
    if (!dryRun) {
      await rm(destWiki, { recursive: true, force: true });
      await mkdir(path.dirname(destWiki), { recursive: true });
      await cp(legacyWiki, destWiki, { recursive: true, force: true });
    }
    replacedContent = true;
  }

  const copiedAssets = [];
  for (const assetSubdir of ['src/assets/articles', 'src/assets/branding']) {
    const legacyAssetDir = path.join(legacyRoot, assetSubdir);
    if (!existsSync(legacyAssetDir)) continue;
    const destAssetDir = assertInside(targetRoot, path.join(targetRoot, assetSubdir));
    if (!dryRun) {
      await rm(destAssetDir, { recursive: true, force: true });
      await mkdir(path.dirname(destAssetDir), { recursive: true });
      await cp(legacyAssetDir, destAssetDir, { recursive: true, force: true });
    }
    copiedAssets.push(assetSubdir);
  }
  const legacyPublicDir = path.join(legacyRoot, 'public');
  if (existsSync(legacyPublicDir)) {
    const destPublicDir = assertInside(targetRoot, path.join(targetRoot, 'public'));
    if (!dryRun) {
      await mkdir(destPublicDir, { recursive: true });
      await cp(legacyPublicDir, destPublicDir, { recursive: true, force: true });
    }
    copiedAssets.push('public');
  }

  const mergedLocales = [];
  const mergedLocaleTexts = [];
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
      const legacyExplicitScene = legacyJson?.home?.hero?.scene?.enabled === true;
      const hasHeroMedia = Boolean(
        (typeof merged?.home?.hero?.videoId === 'string' && merged.home.hero.videoId.trim()) ||
        (typeof merged?.home?.hero?.coverImage === 'string' && merged.home.hero.coverImage.trim()),
      );
      if (!legacyExplicitScene && hasHeroMedia && merged?.home?.hero?.scene && typeof merged.home.hero.scene === 'object') {
        merged.home.hero.scene.enabled = false;
      }
      const serialized = JSON.stringify(merged, null, 2) + '\n';
      mergedLocaleTexts.push(serialized);
      if (!dryRun) {
        await mkdir(path.dirname(destLocalePath), { recursive: true });
        await writeFile(destLocalePath, serialized, 'utf8');
      }
      mergedLocales.push(`src/locales/${entry.name}`);
    }
  }

  const prunedDemoFiles = [];
  if (pruneDemo) {
    const contentSourceDir = dryRun && existsSync(legacyWiki) ? legacyWiki : destWiki;
    const configSourceDir = dryRun ? path.join(legacyRoot, 'src/config') : path.join(targetRoot, 'src/config');
    const corpus = [
      await collectTextUnder(contentSourceDir),
      await collectTextUnder(configSourceDir),
      ...mergedLocaleTexts,
    ].join('\n');

    const targetModels = assertInside(targetRoot, path.join(targetRoot, 'public/models'));
    const hasLegacyModels = existsSync(path.join(legacyRoot, 'public/models'));
    const usesModels = /\/models\/|ModelViewer/.test(corpus);
    if (existsSync(targetModels) && !hasLegacyModels && !usesModels) {
      if (!dryRun) await rm(targetModels, { recursive: true, force: true });
      prunedDemoFiles.push('public/models');
    }

    const targetShowcase = assertInside(targetRoot, path.join(targetRoot, 'public/images/showcase'));
    const hasLegacyShowcase = existsSync(path.join(legacyRoot, 'public/images/showcase'));
    const usesShowcase = /images\/showcase/.test(corpus);
    if (existsSync(targetShowcase) && !keepInteractiveShowcase && !hasLegacyShowcase && !usesShowcase) {
      if (!dryRun) await rm(targetShowcase, { recursive: true, force: true });
      prunedDemoFiles.push('public/images/showcase');
    }

    const targetHomeImages = assertInside(targetRoot, path.join(targetRoot, 'public/images/home'));
    if (existsSync(targetHomeImages)) {
      const homeEntries = await readdir(targetHomeImages, { withFileTypes: true });
      for (const entry of homeEntries) {
        if (!entry.isFile() || !/^template-.*\.webp$/i.test(entry.name)) continue;
        const legacyHomeFile = path.join(legacyRoot, 'public/images/home', entry.name);
        if (existsSync(legacyHomeFile) || corpus.includes(entry.name)) continue;
        if (!dryRun) await rm(path.join(targetHomeImages, entry.name), { force: true });
        prunedDemoFiles.push(`public/images/home/${entry.name}`);
      }
    }
  }

  const validateContentDir = dryRun ? path.join(legacyRoot, 'src/content') : path.join(targetRoot, 'src/content');
  const validatedImportsCount = existsSync(validateContentDir)
    ? await validateMigratedImports({
      contentDir: validateContentDir,
      srcDir: path.join(targetRoot, 'src'),
      extraExisting: virtualTargetFiles,
    })
    : 0;

  let linkedModules = false;
  if (linkModules) {
    const srcModules = path.resolve(linkModules);
    if (!existsSync(srcModules)) {
      throw new Error(`node_modules directory to link not found: ${srcModules}`);
    }
    const destModules = assertInside(targetRoot, path.join(targetRoot, 'node_modules'));
    if (!existsSync(destModules)) {
      if (!dryRun) {
        await symlink(srcModules, destModules, process.platform === 'win32' ? 'junction' : 'dir');
      }
      linkedModules = true;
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
    copiedComponents,
    replacedContent,
    copiedAssets,
    mergedLocales,
    prunedDemoFiles,
    validatedImportsCount,
    linkedModules,
    updatedPackageJson,
  };
}
