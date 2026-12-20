import { createHash } from 'node:crypto';
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const SAFE_COPY_DIRS = [
  'src/themes',
  'src/styles/modules',
];

const SAFE_COPY_FILES = [
  'src/lib/home-composition.ts',
  'src/lib/widget-registry.ts',
  'src/lib/module-styles.ts',
  'src/components/home/HeroBlocks.astro',
  'src/components/home/blocks/HomeModulesPack.astro',
  'src/components/mdx/ProgressTracker.astro',
  'src/components/mdx/ItemTooltipCard.astro',
];

const DENYLIST_PREFIXES = [
  'src/content',
  'src/config',
  'src/locales',
  'public',
  'site-brief.json',
];

const CONSUMER_CONTRACTS = [
  {
    file: 'src/components/layout/BaseLayout.astro',
    markers: ['moduleStylesCss', 'pageKind'],
    action: 'Merge BaseLayout.astro to accept pageKind and inline moduleStylesCss.',
  },
  {
    file: 'src/components/layout/LocaleLayout.astro',
    markers: ["'pill-dock'", "'atlas-index'", 'pageKind'],
    action: "Merge LocaleLayout.astro to wire 'pill-dock', 'atlas-index', and forward pageKind.",
  },
  {
    file: 'src/components/home/HomePage.astro',
    markers: ['optimizeThumb', 'codex-ledger', 'pageKind="home"'],
    action: 'Merge HomePage.astro to use optimizeThumb, support codex-ledger, and pass pageKind="home".',
  },
  {
    file: 'src/components/article/ArticlePage.astro',
    markers: ['hero-banner', 'db-dossier', 'pageKind="article"'],
    action: 'Merge ArticlePage.astro to support hero-banner, db-dossier, and pass pageKind="article".',
  },
  {
    file: 'src/components/article/ListPage.astro',
    markers: ['pageKind="category"'],
    action: 'Merge ListPage.astro to pass pageKind="category".',
  },
];

function toPosix(pathStr) {
  return pathStr.replace(/\\/g, '/');
}

function lstatIfExists(filePath) {
  try {
    return lstatSync(filePath);
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

function isStrictlyInside(rootReal, targetReal) {
  const rel = toPosix(relative(rootReal, targetReal));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function assertRealDirectory(rawPath, label) {
  const lst = lstatIfExists(rawPath);
  if (!lst) {
    throw new Error(`${label} directory does not exist: ${rawPath}`);
  }
  if (lst.isSymbolicLink()) {
    throw new Error(`Refused symlink/reparse point for ${label} directory: ${rawPath}`);
  }
  if (!lst.isDirectory()) {
    throw new Error(`${label} path is not a directory: ${rawPath}`);
  }
  return realpathSync(rawPath);
}

function assertNoSymlinkChain(rootReal, relPosix, label) {
  const normalized = toPosix(relPosix).replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    throw new Error(`Refused unsafe ${label} path: ${relPosix}`);
  }
  let current = rootReal;
  for (const segment of segments) {
    current = join(current, segment);
    const lst = lstatIfExists(current);
    if (!lst) break;
    if (lst.isSymbolicLink()) {
      throw new Error(`Refused symlink/reparse point in ${label} path: ${current}`);
    }
    const currentReal = realpathSync(current);
    if (!isStrictlyInside(rootReal, currentReal)) {
      throw new Error(`Refused ${label} path escaping root: ${current}`);
    }
  }
}

const SYNC_STATE_FILENAME = '.template-sync-state.json';

function parseArgs(argv) {
  let from = '';
  let to = '';
  let apply = false;
  let allowPartial = false;
  let force = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--from') {
      from = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--to') {
      to = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--allow-partial') {
      allowPartial = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/sync-template.mjs --from <templateRoot> --to <siteRoot> [--apply] [--allow-partial] [--force]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!from || !to) {
    throw new Error('Both --from <templateRoot> and --to <siteRoot> are required.');
  }

  return {
    from: resolve(from),
    to: resolve(to),
    apply,
    allowPartial,
    force,
  };
}

function readSyncBaseHashes(toReal) {
  assertNoSymlinkChain(toReal, SYNC_STATE_FILENAME, 'sync state');
  const statePath = join(toReal, SYNC_STATE_FILENAME);
  const lst = lstatIfExists(statePath);
  if (!lst || !lst.isFile()) return {};
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    return parsed && typeof parsed.base_hashes === 'object' && parsed.base_hashes ? parsed.base_hashes : {};
  } catch {
    return {};
  }
}

function assertSafeDestination(siteRootReal, relPosix, destAbs) {
  const normalizedRel = toPosix(relPosix).replace(/^\/+/, '');
  const relCheck = toPosix(relative(siteRootReal, destAbs));

  if (relCheck === '' || relCheck.startsWith('..') || isAbsolute(relCheck)) {
    throw new Error(`Refused destination outside site root: ${destAbs}`);
  }

  for (const denied of DENYLIST_PREFIXES) {
    if (
      normalizedRel === denied ||
      normalizedRel.startsWith(`${denied}/`) ||
      relCheck === denied ||
      relCheck.startsWith(`${denied}/`)
    ) {
      throw new Error(`Refused denylisted destination path: ${relCheck}`);
    }
  }

  assertNoSymlinkChain(siteRootReal, normalizedRel, 'destination');
}

function collectFilesRecursive(fromReal, relDir) {
  assertNoSymlinkChain(fromReal, relDir, 'source');
  const absDir = join(fromReal, relDir);
  const results = [];
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const entryRel = toPosix(join(relDir, entry.name));
    const entryAbs = join(fromReal, entryRel);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refused symlink/reparse point in source tree: ${entryAbs}`);
    }
    const entryReal = realpathSync(entryAbs);
    if (!isStrictlyInside(fromReal, entryReal)) {
      throw new Error(`Refused source path escaping template root: ${entryAbs}`);
    }
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fromReal, entryRel));
    } else if (entry.isFile()) {
      results.push(entryRel);
    }
  }

  return results;
}

function checkConsumerContracts(toReal) {
  const requiresMerge = [];

  for (const contract of CONSUMER_CONTRACTS) {
    assertNoSymlinkChain(toReal, contract.file, 'consumer contract');
    const absPath = resolve(toReal, contract.file);
    const lst = lstatIfExists(absPath);
    if (!lst || !lst.isFile()) {
      requiresMerge.push({
        file: contract.file,
        missing_markers: [...contract.markers],
        action: contract.action,
      });
      continue;
    }

    const content = readFileSync(absPath, 'utf8');
    const missingMarkers = contract.markers.filter((marker) => !content.includes(marker));
    if (missingMarkers.length > 0) {
      requiresMerge.push({
        file: contract.file,
        missing_markers: missingMarkers,
        action: contract.action,
      });
    }
  }

  return requiresMerge;
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function main() {
  const { from, to, apply, allowPartial, force } = parseArgs(process.argv.slice(2));

  const fromReal = assertRealDirectory(from, 'Source template');
  const toReal = assertRealDirectory(to, 'Target site');

  const candidateFiles = [];
  const missingInSource = [];

  for (const dir of SAFE_COPY_DIRS) {
    assertNoSymlinkChain(fromReal, dir, 'source');
    const srcDir = join(fromReal, dir);
    const lst = lstatIfExists(srcDir);
    if (!lst || !lst.isDirectory()) {
      missingInSource.push(dir);
      continue;
    }
    candidateFiles.push(...collectFilesRecursive(fromReal, dir));
  }

  for (const file of SAFE_COPY_FILES) {
    assertNoSymlinkChain(fromReal, file, 'source');
    const srcFile = join(fromReal, file);
    const lst = lstatIfExists(srcFile);
    if (!lst || !lst.isFile()) {
      missingInSource.push(file);
      continue;
    }
    candidateFiles.push(file);
  }

  const requiresMerge = checkConsumerContracts(toReal);

  if (missingInSource.length > 0) {
    const summary = {
      mode: apply ? 'apply' : 'dry-run',
      allow_partial: allowPartial,
      from: toPosix(fromReal),
      to: toPosix(toReal),
      planned_or_copied: [],
      skipped_unchanged: [],
      missing_in_source: missingInSource,
      requires_merge: requiresMerge,
    };
    console.log(JSON.stringify(summary, null, 2));
    console.error(`Missing required source files/directories: ${missingInSource.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const uniqueFiles = Array.from(new Set(candidateFiles)).sort((a, b) => a.localeCompare(b));
  const baseHashes = readSyncBaseHashes(toReal);
  const nextBaseHashes = { ...baseHashes };
  const pendingCopies = [];
  const plannedOrCopied = [];
  const skippedUnchanged = [];

  // Pre-flight every destination before writing anything.
  for (const relPath of uniqueFiles) {
    const srcAbs = resolve(fromReal, relPath);
    const destAbs = resolve(toReal, relPath);

    assertNoSymlinkChain(fromReal, relPath, 'source');
    assertSafeDestination(toReal, relPath, destAbs);

    const destStat = lstatIfExists(destAbs);
    if (destStat && !destStat.isFile()) {
      throw new Error(`Refused to overwrite non-file destination: ${destAbs}`);
    }

    const srcHash = sha256(srcAbs);
    if (destStat) {
      const destHash = sha256(destAbs);
      if (srcHash === destHash) {
        nextBaseHashes[relPath] = srcHash;
        skippedUnchanged.push(relPath);
        continue;
      }
      const recordedBase = baseHashes[relPath];
      if (recordedBase && destHash !== recordedBase && !force) {
        requiresMerge.push({
          file: relPath,
          reason: 'local_modified_since_last_sync',
          base_sha256: recordedBase,
          local_sha256: destHash,
          upstream_sha256: srcHash,
          action: `Local edits detected in ${relPath}; merge manually or pass --force to overwrite with upstream.`,
        });
        continue;
      }
    }

    pendingCopies.push({ relPath, srcAbs, destAbs, srcHash });
    plannedOrCopied.push(relPath);
  }

  const blockedByContracts = requiresMerge.length > 0 && !allowPartial;
  if (apply && !blockedByContracts) {
    for (const item of pendingCopies) {
      mkdirSync(dirname(item.destAbs), { recursive: true });
      copyFileSync(item.srcAbs, item.destAbs);
      nextBaseHashes[item.relPath] = item.srcHash;
    }
    const statePath = join(toReal, SYNC_STATE_FILENAME);
    writeFileSync(
      statePath,
      JSON.stringify({ schema_version: 1, updated_at: new Date().toISOString(), base_hashes: nextBaseHashes }, null, 2) + '\n',
      'utf8',
    );
  }

  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    allow_partial: allowPartial,
    from: toPosix(fromReal),
    to: toPosix(toReal),
    planned_or_copied: plannedOrCopied,
    skipped_unchanged: skippedUnchanged,
    missing_in_source: missingInSource,
    requires_merge: requiresMerge,
  };

  console.log(JSON.stringify(summary, null, 2));

  if (requiresMerge.length > 0) {
    const files = requiresMerge.map((entry) => entry.file).join(', ');
    console.error(
      `WARNING: Consumer contract check failed for: ${files}. Do NOT treat this upgrade as complete until all requires_merge entries are merged.`,
    );
    process.exitCode = 2;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
