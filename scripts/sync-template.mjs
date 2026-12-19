import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const ALLOWLIST_DIRS = [
  'src/themes',
  'src/styles/modules',
];

const ALLOWLIST_FILES = [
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

function toPosix(pathStr) {
  return pathStr.replace(/\\/g, '/');
}

function parseArgs(argv) {
  let from = '';
  let to = '';
  let apply = false;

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
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/sync-template.mjs --from <templateRoot> --to <siteRoot> [--apply]');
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
  };
}

function assertSafeDestination(siteRoot, relPosix, destAbs) {
  const normalizedRel = toPosix(relPosix).replace(/^\/+/, '');
  const relCheck = toPosix(relative(siteRoot, destAbs));

  if (relCheck.startsWith('..') || isAbsolute(relCheck)) {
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
}

function collectFilesRecursive(rootDir, relDir) {
  const absDir = join(rootDir, relDir);
  const results = [];
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const entryRel = toPosix(join(relDir, entry.name));
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(rootDir, entryRel));
    } else if (entry.isFile()) {
      results.push(entryRel);
    }
  }

  return results;
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function main() {
  const { from, to, apply } = parseArgs(process.argv.slice(2));

  if (!existsSync(from) || !statSync(from).isDirectory()) {
    throw new Error(`Source template directory does not exist: ${from}`);
  }

  const candidateFiles = [];
  const missingInSource = [];

  for (const dir of ALLOWLIST_DIRS) {
    const srcDir = join(from, dir);
    if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
      missingInSource.push(dir);
      continue;
    }
    candidateFiles.push(...collectFilesRecursive(from, dir));
  }

  for (const file of ALLOWLIST_FILES) {
    const srcFile = join(from, file);
    if (!existsSync(srcFile) || !statSync(srcFile).isFile()) {
      missingInSource.push(file);
      continue;
    }
    candidateFiles.push(file);
  }

  const plannedOrCopied = [];
  const skippedUnchanged = [];

  const uniqueFiles = Array.from(new Set(candidateFiles)).sort((a, b) => a.localeCompare(b));

  for (const relPath of uniqueFiles) {
    const srcAbs = join(from, relPath);
    const destAbs = resolve(to, relPath);

    assertSafeDestination(to, relPath, destAbs);

    if (existsSync(destAbs) && statSync(destAbs).isFile() && sha256(srcAbs) === sha256(destAbs)) {
      skippedUnchanged.push(relPath);
      continue;
    }

    if (apply) {
      mkdirSync(dirname(destAbs), { recursive: true });
      copyFileSync(srcAbs, destAbs);
    }
    plannedOrCopied.push(relPath);
  }

  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    from: toPosix(from),
    to: toPosix(to),
    planned_or_copied: plannedOrCopied,
    skipped_unchanged: skippedUnchanged,
    missing_in_source: missingInSource,
  };

  console.log(JSON.stringify(summary, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
