import { parseComposition, type Composition } from '../../src/lib/home-composition';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { parseDesign, type WikiDesign } from '../../src/lib/wiki-design';

import { parsePalette, type Palette } from '../../src/lib/palette';
import { parseWidgetDesign, type WidgetDesign } from '../../src/lib/widget-registry';

export interface SiteBrief extends Composition {
  palette?: Palette;
  widgetDesign?: WidgetDesign;
  designProfile?: WikiDesign;
  gameName: string;
  shortName?: string;
  domain: string;
  tagline?: string;
  description?: string;
  legalNotice?: string;
  officialUrl?: string;
  themeColor?: string;
  platform?: string;
  developer?: string;
  genre?: string;
  releaseDate?: string;
  steamAppId?: number | string;
  steamTitle?: string;
  locales?: string[] | string;
  categories?: string[] | string;
  clearContent?: boolean;
  preset?: 'codes' | 'guides' | 'keep';
  layoutPreset?: 'classic' | 'editorial' | 'databank';
  removeLanding?: boolean;
  heroDescription?: string;
  heroCtaPrimary?: string;
  heroCtaSecondary?: string;
  disableInteractiveShowcase?: boolean;
  packageName?: string;
  repoUrl?: string;
}

function normalizeDomain(domain: string): string {
  return String(domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

function toCsv(value: string[] | string | undefined): string {
  if (!value) return '';
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean).join(',') : String(value).trim();
}

export function briefToAnswers(
  brief: SiteBrief,
  { dryRun = false, keepContent = false, keepLanding = false }: { dryRun?: boolean; keepContent?: boolean; keepLanding?: boolean } = {},
): string[] {
  parseComposition({ homeModules: brief?.homeModules, gameIdentity: brief?.gameIdentity });
  if (brief?.designProfile !== undefined) parseDesign(brief.designProfile);
  if (brief?.widgetDesign !== undefined) parseWidgetDesign(brief.widgetDesign);
  if (brief?.palette !== undefined) parsePalette(brief.palette);
  const gameName = String(brief?.gameName || '').trim();
  const domain = normalizeDomain(brief?.domain || '');
  if (!gameName) throw new Error('Site brief requires a non-empty "gameName".');
  if (!domain) throw new Error('Site brief requires a non-empty "domain".');

  const steamId = brief.steamAppId !== undefined && brief.steamAppId !== null && String(brief.steamAppId).trim() !== ''
    ? String(brief.steamAppId).trim()
    : '';
  const presetCode = brief.preset === 'guides' ? '2' : brief.preset === 'keep' ? '3' : '1';
  const answers: string[] = [
    gameName,
    brief.shortName?.trim() || '',
    domain,
    brief.tagline?.trim() || '',
    brief.description?.trim() || '',
    brief.legalNotice?.trim() || '',
    brief.officialUrl?.trim() || '',
    brief.themeColor?.trim() || '',
    brief.platform?.trim() || '',
    brief.developer?.trim() || '',
    brief.genre?.trim() || '',
    brief.releaseDate?.trim() || '',
    steamId,
  ];
  if (steamId) {
    answers.push(brief.steamTitle?.trim() || gameName);
  }
  answers.push(
    toCsv(brief.locales),
    toCsv(brief.categories),
  );
  if (!keepContent) {
    answers.push(brief.clearContent === false ? 'n' : 'y');
  }
  answers.push(presetCode);
  if (!keepLanding) {
    answers.push(brief.removeLanding === false ? 'n' : 'y');
  }
  if (!dryRun) {
    answers.push('y');
  }
  return answers;
}

export function applyBriefExtras(
  rootDir: string,
  brief: SiteBrief,
  { dryRun = false }: { dryRun?: boolean } = {},
): { updatedLocale: string | null; updatedPackageJson: boolean } {
  const palette = brief.palette === undefined ? undefined : parsePalette(brief.palette);
  const widgets = brief.widgetDesign === undefined ? undefined : parseWidgetDesign(brief.widgetDesign);
  if (brief.homeModules !== undefined || brief.gameIdentity !== undefined) {
    const file = path.resolve(rootDir, 'src/config/home-composition.json');
    const next = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    if (brief.homeModules !== undefined) next.homeModules = brief.homeModules;
    if (brief.gameIdentity !== undefined) next.gameIdentity = brief.gameIdentity;
    parseComposition(next);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    }
  }
  if (!dryRun && (palette !== undefined || widgets !== undefined)) {
    const directory = path.resolve(rootDir, 'src/config');
    fs.mkdirSync(directory, { recursive: true });
    if (palette !== undefined) fs.writeFileSync(path.join(directory, 'palette.json'), JSON.stringify({ palette }) + '\n');
    if (widgets !== undefined) fs.writeFileSync(path.join(directory, 'widget-design.json'), JSON.stringify(widgets, null, 2) + '\n');
  }
  if (brief.designProfile !== undefined) {
    const profile = parseDesign(brief.designProfile);
    if (!dryRun) {
      const directory = path.resolve(rootDir, 'src/config');
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'wiki-design.json'), JSON.stringify({ profile }) + '\n', 'utf8');
    }
  }
  const localeList = toCsv(brief.locales)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const defaultLocale = localeList[0] || 'en';
  const localePath = path.resolve(rootDir, 'src/locales', `${defaultLocale}.json`);
  let updatedLocale: string | null = null;

  const wantsLocaleUpdate = Boolean(
    brief.heroDescription !== undefined ||
      brief.heroCtaPrimary !== undefined ||
      brief.heroCtaSecondary !== undefined ||
      brief.disableInteractiveShowcase !== undefined,
  );

  if (wantsLocaleUpdate && fs.existsSync(localePath)) {
    const localeData = JSON.parse(fs.readFileSync(localePath, 'utf8'));
    localeData.home ||= {};
    localeData.home.hero ||= {};
    if (brief.heroDescription !== undefined) localeData.home.hero.description = brief.heroDescription;
    if (brief.heroCtaPrimary !== undefined) localeData.home.hero.ctaPrimary = brief.heroCtaPrimary;
    if (brief.heroCtaSecondary !== undefined) localeData.home.hero.ctaSecondary = brief.heroCtaSecondary;
    if (brief.disableInteractiveShowcase === true && localeData.home.interactiveShowcase && typeof localeData.home.interactiveShowcase === 'object') {
      localeData.home.interactiveShowcase.enabled = false;
    }
    if (!dryRun) {
      fs.writeFileSync(localePath, JSON.stringify(localeData, null, 2) + '\n', 'utf8');
    }
    updatedLocale = `src/locales/${defaultLocale}.json`;
  }

  let updatedPackageJson = false;
  const pkgPath = path.resolve(rootDir, 'package.json');
  const domain = normalizeDomain(brief.domain);
  if (fs.existsSync(pkgPath) && (domain || brief.packageName || brief.repoUrl)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (brief.packageName) pkg.name = brief.packageName.trim();
    if (domain) pkg.homepage = `https://${domain.replace(/^www\./i, '')}`;
    if (brief.repoUrl) {
      pkg.repository = typeof pkg.repository === 'object' && pkg.repository
        ? { ...pkg.repository, url: brief.repoUrl.trim() }
        : { type: 'git', url: brief.repoUrl.trim() };
    }
    if (!dryRun) {
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    }
    updatedPackageJson = true;
  }

  return { updatedLocale, updatedPackageJson };
}
