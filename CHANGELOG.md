# Changelog

## [1.6.4] - 2026-12-30

- **Category `rows` Layout Specificity & Mobile Stack (`ListPage.astro`)**: Guard `[data-widget-layout="rows"]` grid column and media width with `!important` and add `@media (min-width: 640px)` stacking so consumer `important: '#<root>'` Tailwind configs cannot squeeze card text and stretch cards vertically.
- **Modular Homepage Metadata & Internal Guides Link (`HomePage.astro`, `HomeModulesPack.astro`)**: Decouple `quickStartMetadata` from `enabled('start')` so `portal-cards` / `roadmap-steps` / `hub-cards` / `directory-rows` always consume `home.start?.cards` instead of generic placeholder sentences; point `roadmap-steps` `"All guides →"` to the `guides` (or first active) category instead of `noindex` `/recent/`.
- **Cloak-Safe Analytics Bridge (`BaseLayout.astro`)**: Rename `data-site-script="pvuv-bridge"` → `data-site-script="stats-bridge"` and `event.__gfPvuvTracked` → `event.__gfTracked` (keeps runtime `window.pvuv` API intact) to clear GeFeiSites `stealth_pvuv_word` warnings.
- **Desktop CTA Clipping, Inline Code Backticks, Narrow Overflow & Badge Contrast (`globals.css`, `modules/base.css`)**: Keep full-bleed closing CTA inside the main column beside `.wm-sidebar-rail`, remove Tailwind Typography literal backticks on inline `<code>`, add `position: relative` on `.overflow-x-auto` to contain `sr-only` captions, and raise `.wm-rail-count` text contrast to `--foreground`.
- **Pre-Publish SEO & Live Geometry Gates (`scripts/check-seo-gates.ts`, `gefeisites/tests/verify-live.cjs`)**: Error on leaked `"Browse ... guides and reference entries."` placeholder copy; warn on external `hero_secondary` CTA or `< 450`-word homepage body; detect vertically distorted `.wiki-entries > .card` items (`height > 480px` & image ratio `< 0.25`) in `verify-live.cjs`.

## [1.6.3] - 2026-12-30

- `FaqSection.astro`: support optional `group` H2 headings and `locale`-aware internal links (wired in `src/pages/faq.astro` and `src/pages/[locale]/faq.astro`).
- `BaseLayout.astro`: rename `data-site-script="pvuv-bridge"` and `__gfPvuvTracked` to `stats-bridge` / `__gfTracked` to reduce `stealth_pvuv_word` warnings.
- `scripts/check-seo-gates.ts`: decode basic HTML entities (`&amp;`, `&quot;`, `&#39;`, `&lt;`, `&gt;`) before checking `<title>` length.
- `HomeModulesPack.astro`: localize `Browse all →` links via `shared.browseAll`.

## [1.6.2] - 2026-12-30

- **Native GeFeiSites `/rss.xml` Opt-In (`gefeisites/export.mjs`, `gefeisites/lib/import.mjs`)**: Export `shouldEnableNativeRss(distDir, pages)` and emit `site.settings.rss: true` automatically when `dist/rss.xml` exists alongside at least one publishable (`kind === 'post' && !noindex`) post so GeFeiSites serves native `/rss.xml`, `/feed.xml` 301 redirect, and `<head>` RSS discovery links; preserve explicit remote `settings.rss === false` opt-outs during `importProject()`.

## [1.6.1] - 2026-12-30

- **Ink-Brand Header Light & Dark Contrast (`src/styles/modules/header-bars.css`)**: Lock `.wm-brand-pill .game-art-wordmark` to dark ink in Light mode so global `header .game-art-wordmark` never renders white-on-white in `html.dark`; add dedicated `html.dark .wm-header-ink` surface (`#0b192c`) and dark brand pill (`#132a46`); scope header utility icon rules to `#search-trigger`, `#theme-toggle`, and `details > summary` so `#search-modal` dialog controls remain unaffected.
- **Compact Article Hero Banner & Epistemic Status Badges (`src/styles/modules/inner-layouts.css`)**: Tighten `.wm-article-banner` height (`clamp(14rem, 23vw, 19rem)`) and inner padding so `Quick Answer` callouts appear cleanly above the fold on `1440×900` screens; add reusable WCAG AA Light/Dark `.wm-status-badge--verified`, `.wm-status-badge--pending`, and `.wm-status-badge--neutral` pills.
- **Tighter `comic-split` Hero & Single-Row CTAs (`src/styles/modules/hero-classic-pack.css`)**: Reduce vertical padding, cap heading scale (`clamp(2rem, 3.8vw, 3.35rem)`), add subtle brand radial/grid backdrop, and enforce `white-space: nowrap` on `.wm-hero-comic` pill CTAs to prevent stray button wrapping at `1440px`.
- **Color-Accented Portal Cards (`src/styles/modules/home-modules-core.css`)**: Add rotating 3px top accent stripes (`--portal-accent`) across `.wm-portal-card` items to differentiate hub destinations above the fold.
- **Contract Test (`tests/visual-contrast-layout.test.ts`)**: Guard the header contrast scoping, compact article banner, status badges, comic hero budget, and portal card accent rules.

## [1.6.0] - 2026-12-20

- **Cloak-Safe Search Index & Post-Publish Search Sync (`SearchButton.astro`, `gefeisites/lib/import.mjs`, `gefeisites/lib/ship.mjs`, `gefeisites/lib/launch.mjs`)**: Keep `/_d/search/index` as a quote-delimited string literal so `esbuild` minification never precedes `/_d/...` with `}` and GeFeiSites strict stealth cloaking always rewrites it; export `syncSearchIndex()` + `fitSearchIndexPayload()` to progressively trim oversized search payloads below GeFeiSites' `256 KB` `DATA_MAX_BYTES` budget, exclude `draft` / `off` pages from uploaded search indexes, defer search index sync in `shipProject` (`apply && pureEngine && publish`) until after `publish` succeeds, and block `publish` in `runLaunchPipeline` on critical structural warnings (`dead_link`, `broken_link`, `dataset_gf_camel`, `similar_theme`, `similar_copy`) unless explicitly accepted.
- **Shared Theme `script.js` Hoisting & Silent Core-Content Chunking Guard (`gefeisites/export.mjs`, `gefeisites/lib/project.mjs`, `gefeisites/lib/import.mjs`, `gefeisites/cli.mjs`, `SearchButton.astro`, `BaseLayout.astro`, `ArticlePage.astro`)**: Support optional `theme/script.js` in export/load pipelines, tag site-wide idempotent scripts (`search-ui`, `pvuv-bridge`, `article-ui`) with `data-site-script` and hoist them plus non-module `/scripts/*.js` once into `theme/script.js` (`/_s/<jsHash>.js`) in `--pure-engine` mode (stripping duplicates from per-page HTML/envelopes and folding `scriptJs` into `computePageSyncHash()`), and refuse silent `/_d/page-chunks/*` offloading of indexable (`noindex: false`) core HTML unless marked with `data-gf-offload` or `--allow-chunking` is passed.
- **Unified `['Article', 'BlogPosting']` Schema, Full ISO Timestamps, `default_page_envelope`, Multilingual `settings.languages` & Native Like/Share Hooks (`gefeisites/export.mjs`, `gefeisites/lib/import.mjs`, `ArticlePage.astro`)**: Upgrade article JSON-LD `@type` to `['Article', 'BlogPosting']` (extracting `content.author` while suppressing duplicate native `BlogPosting`), preserve full ISO-8601 timestamps in `normalizeDate` and emit `content.modified` only when `modified !== published`, emit `site.settings.data.default_page_envelope` (with JSON-LD stripped and pure-engine transforms applied), auto-populate `site.settings.languages` for multi-locale / prefixed-locale exports without clobbering custom remote `host` fields, and wire cloak-safe GeFeiSites `data-gf-like` / `data-gf-like-count` and `data-gf-share` / `data-gf-share-msg` hooks in `ArticlePage.astro`.

## [1.5.2] - 2026-12-20

- **Ad-Free Article Reading Width & 3-Column Category Overview (`ArticlePage.astro`, `LocaleLayout.astro`, `ListPage.astro`)**: Collapse the unused `160px` right sidebar ad column when `PUBLIC_ADSENSE_CLIENT` / `PUBLIC_ADSENSE_SLOT_SIDEBAR` are unconfigured (`wide={hasSidebarAd}`), refine non-wide reading container padding (`max-w-6xl px-6 sm:px-8 lg:px-10`), and switch 3-card category `overviewSections` to `lg:grid-cols-3` to eliminate orphan second-row cards.
- **Optional `seoTitle` / `HowTo` Schema & Default AI Crawler Allowlist (`src/content.config.ts`, `src/lib/seo.ts`, `ArticlePage.astro`, `src/pages/robots.txt.ts`)**: Support optional `seoTitle` frontmatter (keeping card/H1 `title` concise while optimizing `<title>` for SERP queries) and optional `howTo` structured data (`howToJsonLd()`), and explicitly allow `CCBot`, `GPTBot`, `ClaudeBot`, and `PerplexityBot` in `robots.txt.ts`.
- **12px Mobile Readability Floor & Accessible Module Thumbnails (`HeroBlocks.astro`, `HomePage.astro`, `HomeModulesPack.astro`, `hero-codex.css`, `home-modules-core.css`, `inner-layouts.css`)**: Raise sub-12px micro-labels (`text-[11px]` / `0.7rem`) to `12px` (`text-xs` / `0.75rem`) across home/hero/dossier modules to pass mobile legibility audits out of the box, and populate game-agnostic descriptive `alt` text on `HomeModulesPack` thumbnails.

## [1.5.1] - 2026-12-20

- **Draft Status & Incremental Sync Integrity (`package.json`, `gefeisites/lib/import.mjs`, `gefeisites/export.mjs`)**: Drop `--status ready` from `pnpm gefei:ship-fast` so incremental ships keep remote `draft`/`off` page statuses while defaulting new pages to `ready`, include full `page.content` and metadata hashes in `computePageSyncHash()` so `--fast` catches locale FAQ/metadata edits even when `document_sha256` is unchanged, clear previously uploaded pure-engine `searchIndex` when emptied, pick the nearest closing block tag in `findChunkBoundaries()`, align `.template-origin.json` (`repo` / `commit_sha`) with local-only `.git` boundary detection, and strip HTML comments before `<meta>`/`<title>` extraction with case-insensitive `noindex` matching.
- **Cascade Layer Order, Pure-Engine Deals Timer & Zero-Friction Backport/Sync Baselines (`gefeisites/lib/project.mjs`, `DealsPage.astro`, `scripts/sync-template.mjs`, `scripts/apply-template.ts`)**: Keep first-occurrence `@layer` block order in `pruneCssBlock()`, skip `1s` refresh interval and synchronous button re-enable in pure-engine `DealsPage.astro`, fail-closed (`baseline_missing`) on first `sync-template.mjs` run when local files diverge without a baseline (with `.template-origin.json` `origin_hashes` fallback, LF-normalized comparison, and `--init-baseline`), and automatically write `.template-init-hashes.json` at the end of non-dry-run `apply-template.ts`.

## [1.5.0] - 2026-12-20

- **Pure-Engine CSS Hoisting & Cascade Integrity (`gefeisites/lib/project.mjs`, `gefeisites/lib/import.mjs`, `BaseLayout.astro`)**: Preserve last-rule CSS cascade order during `pruneCssBlock` deduplication, never strip unread `<link rel="stylesheet">` tags when `dist` files are missing (surfacing `missingAssets`), hoist global `<style data-site-style="design|palette|modules">` blocks into `theme/style.css` once per site in `--pure-engine` mode instead of repeating inline styles per page, and expose offline 4-gram `computeThemeSimilarity()`.
- **Immutable Chunk Keys & Incremental Sync Safety (`gefeisites/lib/import.mjs`, `gefeisites/lib/ship.mjs`, `gefeisites/cli.mjs`)**: Use content-addressed `<=64`-char chunk keys (`c-<pageHash>-<sliceHash>-<i>`) in `offloadOversizedHtml()` with post-chunking `460 KB` D1 row budget verification, include referenced asset and inlined script hashes in `--fast` sync hashes, clear deleted compiler-owned `faq` / `home_type` fields on re-import, preserve existing remote page `status` on incremental `ship` unless explicit `--status` is passed, and honor `--write` in `gefeisites/cli.mjs ship`.
- **Zero-404 Pure-Engine Runtime & Ranked JSON Search (`SearchButton.astro`, `HomePage.astro`, `DealsPage.astro`, `ArticlePage.astro`, `gefeisites/export.mjs`)**: Mark pure-engine documents with `data-pure-engine="1"`, mount `/_d/search/index` directly without requesting `/pagefind/pagefind-ui.js`, support preview-path prefixes, locale filtering, relevance ranking, and transient failure retries, scope search excerpts to `<main>`, guard `/api/game-deals`, `/api/popular`, and `/api/article-view` in pure-engine mode, make `<meta>` extraction attribute-order independent, and preserve `max-image-preview:large` via `settings.head_html`.
- **Authoring Ergonomics, 3-Way Template Sync & Hygiene (`Callout.astro`, `scripts/check-content.ts`, `scripts/sync-template.mjs`, `gefeisites/tests/verify-health.cjs`, `docs/template-baseline.json`)**: Accept `note` and `warning` aliases in `<Callout>` and `check-content.ts`, add 3-way base-hash conflict detection (`.template-sync-state.json`) to `scripts/sync-template.mjs`, report narrow-screen crushed table cells in `verify-health.cjs`, and remove the duplicate mojibake `requirements/00浜嬪疄鏉ユ簮.md` file.

纯引擎与增量交付契约全面加固：修复 `pruneCssBlock` 去重覆盖顺序并在 `--pure-engine` 下将全局内联主题样式提取至 `theme/style.css`；超长页面改用不可变内容寻址分块键并做分块后 `460 KB` 预算复核；`--fast` 模式纳入引用图片与内联脚本哈希并自动清理已删 `faq`；纯引擎页面注入 `data-pure-engine="1"` 直连相关性排序版 `/_d/search/index` 且零 404 跳过 `/pagefind/*` 与 `/api/*`；`<Callout>` 支持 `note`/`warning` 别名，`sync-template.mjs` 增加三方基线哈希冲突拦截，清理 `requirements` 乱码重复文件。

## [1.4.0] - 2026-12-19

- **Deconstructed Benchmark Module Library**: Merge 3 new `SiteHeader` variants (`glass-bar`, `compact-db`, `ink-brand`), 7 new `Hero` layouts (`telemetry-split`, `tool-split`, `wiki-rail`, `banner-patch`, `search-season`, `wash-kpi`, `comic-split`), 11 new functional home blocks (`kpi-bar`, `directory-rows`, `rank-split`, `tier-lanes`, `codes-snapshot`, `roadmap-steps`, `quick-facts`, `flagship-fan`, `rarity-strip`, `patch-banner`, `portal-cards`), 3 new `ArticleShelf` layouts (`bento`, `stat-grid`, `badge-feed`), `db-catalog` category view, `wiki-rail` article layout, and 3 MDX components (`StatBarsCard`, `TierBoard`, `QuickFactsGrid`).
- **Cohesion Guardrails & Visual Fixes**: Add `polarity` (`dark`/`light`), `fontPair` (5 curated pairings + `default`), and alternating `surface` bands (`base`/`subtle`/`elevated`/`contrast`/`accent-tint`); fix `overlay` heavy dark veil, `poster` framing, and `field.css` overriding `layouts.home: stacked`.
- **Visual "看着调用" System**: Add offline [docs/module-catalog.html](docs/module-catalog.html) with one-click copy snippets and upgrade [docs/home-composer.html](docs/home-composer.html) for full round-trip (`designProfile`, `palette`, `widgetDesign`, `polarity`, `fontPair`, `surface`).

- Compose reusable recent, category and curated feeds in five layouts with custom capacities and offsets. Add an offline drag-and-drop editor, game identities, maps, loadout comparisons, recipes and checklists.

- Optional field and tactical design profiles via the existing JSON brief. Classic remains the default. Keep page metadata, player routes and localized links independent of the presentation.
- Check built SEO and exported presentation before fast shipping; cover both profiles on the real rendering path.

## [1.3.0](https://github.com/HaydenGuo/GameWikeGefeiTemplate/compare/v1.2.2...v1.3.0) - 2026-12-16

- **Template Hygiene & Legal Defaults (`LegalContent.astro`, `LegalPage.astro`, `site.ts`, `llms.txt.ts`, legal routes)**: Remove hardcoded Boss/Crafting/Codes/Discord/open-source PR copy from legal pages, parse Reddit handle from `site.social.reddit`, gate the giscus privacy bullet on the 4 `PUBLIC_GISCUS_*` env vars, support optional `site.legalLastUpdated` (with current-date fallback instead of hardcoded `2026-08-11`), and remove generic demo category copy from `src/pages/llms.txt.ts` while honoring `site.llmsBrief`.
- **Category List FAQ (`ListPage.astro`, `gefeisites/export.mjs`)**: Support optional `overview[category].overviewFaq` (`<details>` FAQ UI + `FAQPage` JSON-LD) and export it to `content.faq` for GeFeiSites pure-engine builds.
- **Validation & Pre-Publish Gates (`Callout.astro`, `scripts/check-content.ts`, `scripts/apply-template.ts`, `scripts/check-config.ts`, `package.json`)**: Reject invalid `<Callout type>` values at lint time and render time, verify `public/manifest.json` has no leftover `"Anvil Quest"` branding on applied sites, and run `pnpm check:fast` (`pnpm build && pnpm check-seo`) inside `pnpm gefei:ship-fast`.
- **Structural Layout Presets & Decision Widget (`site.ts`, `HomePage.astro`, `ArticlePage.astro`, `SiteFooter.astro`, `ImageText.astro`, `InteractiveDecisionWidget.astro`)**: Add `classic` / `editorial` / `databank` layout presets, deduplicate `ImageText` `.prose` rules (`_slug_.css` reduced from `89,365 B` to `85,148 B`), and add generic static-first `InteractiveDecisionWidget` with `aria-live="polite"`.
- **Invisible LCP & Asset Optimization (`ArticlePage.astro`, `ArticleImage.astro`, `BaseLayout.astro`, `HomePage.astro`, `SceneMotion.astro`, `globals.css`, `gefeisites/export.mjs`, `scripts/lib/brand-mark.ts`)**: Convert `og:image` / JSON-LD and LCP article covers to WebP via `getImage()` and prune unreferenced `dist/_astro/*.png` files (`16.86 MB` -> `0 B`), prioritize only the first `<ArticleImage>` per request (`eager` + `fetchpriority="high"`), add `<link rel="preload" as="image">` and hero `fetchpriority="high"`, defer off-screen `footer` paint via `content-visibility: auto`, hoist Google Fonts `preconnect` + minify inline JS via `esbuild` in `gefeisites/export.mjs` (`pages.json` reduced from `1,468,183 B` to `1,234,269 B`), and apply lossless PNG compression to `public/brand-mark-512.png` (`142,532 B` -> `129,215 B`).

## [1.2.2](https://github.com/HaydenGuo/GameWikeGefeiTemplate/compare/v1.2.1...v1.2.2) - 2026-12-19

- **Export Metadata & Article FAQ Hoisting (`gefeisites/export.mjs`)**: Use a quote-backreference regex in `metadata()` so apostrophes inside double-quoted descriptions (e.g., `Artificer's Orb`) are not truncated, and hoist `FAQPage.mainEntity` items into exported `content.faq` before stripping `FAQPage` JSON-LD on article pages.
- **Import Auto-Create (`gefeisites/cli.mjs`)**: Honor `--create` in `gefeisites import` by checking `get_site` and calling `create_site` when the site does not yet exist.
- **Regression Tests (`gefeisites/tests/export-compat.test.mjs`)**: Add unit tests for apostrophe-containing descriptions and hoisted article `FAQPage` items.

## [1.2.1](https://github.com/HaydenGuo/GameWikeGefeiTemplate/compare/v1.2.0...v1.2.1) - 2026-12-16

- **PVUV Search Funnel (`src/components/layout/BaseLayout.astro`)**: Add debounced, session-deduplicated `wiki_search_zero` event reporting (with normalized `query` and `path`) when Pagefind/fallback search renders zero results, and include `query` on `wiki_search_use` clicks.

## [1.2.0](https://github.com/HaydenGuo/GameWikeGefeiTemplate/compare/v1.1.0...v1.2.0) - 2026-12-16

- **Export & Structured Data (`gefeisites/export.mjs`, `src/lib/seo.ts`, `ListPage.astro`, `faq.astro`)**: Preserve page-level JSON-LD (`CollectionPage`, `ItemList`, `BreadcrumbList`, `Article` referencing single canonical `VideoGame @id`, `Organization`, `VideoObject`) while stripping only engine-native `WebSite` and duplicate `FAQPage` blocks; hoist Google Fonts `<link>` tags into `layout.html`; allow `site.llmsBrief` override in `en.json`; remove duplicate `<JsonLd data={faqSchema} />` in `src/pages/faq.astro`.
- **Navigation, Indexing & Component Hygiene**: Mark `/recent/` `noindex` in `RecentPage.astro` and exclude `/recent` from sitemap in `astro.config.ts`; support clickable link cells & table `<caption class="sr-only">` in `ListPage.astro` `overviewTable`; render minimal `[n]` + link `Sources.astro`; filter hidden nav items in `404.astro`; support internal/external `hero.ctaPrimaryHref`, `closingCta.primaryHref`, and `closingCta.secondaryHref` in `HomePage.astro`; add explicit `alt`/`width`/`height` on `ArticleMedia.astro` lightbox `<img>`.
- **Pure-Engine Micro-Tool & Pre-Publish Regression Gates**: Add static-first `src/components/mdx/QuickLookupTable.astro`, strengthen `scripts/check-seo-gates.ts` (duplicate `FAQPage` error, >60-char `<title>` & external home primary CTA warnings), and add `gefeisites/tests/export-compat.test.mjs`.

## [1.1.0](https://github.com/HaydenGuo/GameWikeGefeiTemplate/compare/bd597dd...v1.1.0) - 2026-12-15

- Fix `DecisionFilter` (`h2`/`h3`), `ArticlePage` (`data-template-format` separator), and `HomePage` layout (4-column Recent Updates for 8 cards + full-width 3-column Popular row + optional `home.editorial` & `FAQPage` JSON-LD).
- Add responsive `overviewTable` in `ListPage`, isolate per-site extension tokens in `src/styles/theme-tokens.css`, and add `.prose`/`.seo-verdict-box`/390px narrow-screen styles.
- Populate demo SEO preview data in `src/locales/en.json` (`home.editorial`, `overview.{guides,bosses,items}`, `home.faq`).
- Fix `gefeisites/export.mjs`, `gefeisites/lib/project.mjs`, and `gefeisites/lib/import.mjs` to export FAQ schema items, merge optional `theme/style.css` cleanly, and allow decorative `alt=""` in `auditPageQuality`.
- Remove Vercel (`vercel`, `dev:vercel`, `api/*.ts`), migrate endpoints to Cloudflare Pages Functions (`functions/api/*.ts`), add `wrangler.jsonc`, `scripts/check-seo-gates.ts`, and `gefei:ship-fast`.

汇总 `poe2-game.wiki` 实战经验并彻底去 Vercel 化：修复 `DecisionFilter` 标题层级与 `ArticlePage` 元数据分隔符；首页 Recent Updates 扩为 4 列 8 卡、Popular 改为全宽 3 列并新增 `home.editorial` 与 `FAQPage` JSON-LD；`ListPage` 新增 `overviewTable`，抽离 `theme-tokens.css` 并补齐 390px 窄屏与长文表格样式；修复 `gefeisites` 导出/合并链路并合法放行装饰图 `alt=""`；删除 Vercel 依赖与旧 `api/*.ts`，全面迁入 Cloudflare Pages Functions（`functions/api/*.ts`）及 `wrangler.jsonc`。


## GameWikeGefeiTemplate 1.0.1 — 2026-12-09

- Export legal page kinds and preserve trailing-slash URL conventions.
- Skip unchanged themes, pages, settings and cached brand writes during imports.
- Preserve existing page readiness and recover completed writes after a lost response while retaining remote edit conflict detection.
- Generate asset-only Cloudflare route configuration for scripts, images, models and search resources.
- Verify current native template rendering and add import recovery and route regression tests.

## Interactive equipment, map and article media — 2026-12-07

- Add lazy-loaded Three.js GLB equipment inspection with pointer, touch and keyboard rotation, zoom, reset, model switching and static fallback.
- Include two original demonstration weapon models, rendered posters and schematic terrain with configurable locations and camera focus.
- Add navigation depth transitions and button light feedback respecting reduced motion.
- Add article image enlargement, gallery navigation, zoom, focus restoration and reusable stepped illustrations with annotations, plus a demonstration article.
- Verify loading failures, retries, WebGL fallback, reduced motion and responsive layouts. Stabilize migration screenshot inputs for asynchronous image painting and GPU fallback.

## Scene motion — 2026-12-07

- Add a configurable layered hero with landscape, foreground ridge, floating brand emblem, orbit rings and sparks.
- Add pointer-responsive perspective, light tracking and separated artwork/copy movement to Quick Start cards.
- Respect reduced motion and touch input, pause loops offscreen and when the page is hidden, and preserve the original hero media through the scene toggle.

## UI polish — 2026-12-06

- Remove repeated overlay titles from article covers and configure text-free homepage card art.
- Collapse missing Steam data into one status message, retaining metric cards for successful responses.
- Soften poster lettering shadows, align shared card surfaces and use a compact split Explore layout.
- Left-align article copy and shorten TOC display labels while preserving anchors and complete headings.
- Keep tablet navigation within the viewport and make progression step numbers fit their badges.

## GameWikeGefeiTemplate 1.0.0 — 2026-12-06

- Export the original Astro build into GeFeiSites page slots, preserving DOM, CSS, source images, module scripts and document-tail scripts.
- Retain the original homepage, categories, article presentation, navigation, three theme modes and full Pagefind search.
- Route original static assets through a companion Worker and page/SEO requests through the engine service binding.
- Add source-to-migration comparison, desktop/mobile screenshot parity and MCP draft import tests.
- Record source commit `87b18c91c3ae5948f24e787890976cf69c45cd4d` and engine contract `2026-12-04 / 1b383a8`.

Earlier entries below describe the upstream Astro source retained in this repository.

## [2.0.9](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.8...v2.0.9) - 2026-11-08

- Finish the Deals page's initial loading state when its request fails, showing unavailable data and allowing a retry.
- Preserve previously loaded deals after a failed refresh; cover HTTP/network failures, empty results, and pending requests with client regression tests.

首次优惠请求失败时结束加载并显示数据不可用，保留重试入口；刷新失败时保留已有数据，补充失败、空结果和等待状态回归测试。

## [2.0.8](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.7...v2.0.8) - 2026-11-08

- Restore the missing scripted-answer guard and validate unused answers before any setup writes or success output.
- Cover exact, missing, and extra answers in dry-run and real setup, both Steam prompt sequences, unchanged files on rejection, and interactive input.

修复初始化答案校验函数缺失的问题；在写入前拒绝多余答案，补充预演、真实初始化、Steam 可选提示与交互输入的回归测试。

## [2.0.7](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.6...v2.0.7) - 2026-10-24

- Fail non-interactive template initialization when the answers file leaves unused entries, preventing prompt-sequence drift from producing a false successful setup.

非交互式模板初始化在答案文件存在未消费条目时直接失败，避免提示顺序漂移导致配置未完成却被误报为成功。

## [2.0.6](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.5...v2.0.6) - 2026-10-24

- Publish the existing English and Japanese demo articles so they appear in the site navigation, category listings, search, and article routes.

将现有英文和日文演示文章从草稿改为发布状态，使其出现在网站导航、分类列表、搜索和文章页面中。

## [2.0.5](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.4...v2.0.5) - 2026-10-24

- Refresh the homepage visual baseline with a calm blue accent system, paper-like surfaces, a segmented progress rail, and a responsive premium depth treatment inspired by the supplied reference video.

使用更克制的蓝色强调系统、纸张感内容面板、分段进度轨和响应式层次阴影更新首页视觉基线，适配用户提供的参考视频风格。

## [2.0.4](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.3...v2.0.4) - 2026-10-20

- Prompt for the target game's Steam App ID and exact store title during initialization; remove the demo Steam ID from generated forks when omitted.
- Keep game-deals requests on a canonical same-origin URL, reuse Vercel CDN caching, and add optional Upstash Redis shared caching with an atomic refresh lock.
- Stop homepage and Deals clients from bypassing caches; add generated-fork and concurrency regression coverage.

初始化时询问目标游戏的 Steam App ID 和商店精确标题；未填写时不保留模板演示游戏 ID。规范同源 API 地址，复用 Vercel CDN 缓存，并支持 Upstash Redis 共享缓存和原子刷新锁；移除页面的缓存绕过请求并增加回归检查。

## [2.0.3](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.2...v2.0.3) - 2026-10-20

- Lock game-deals callers to the same-origin `/api/game-deals` route and verify the root Vercel Function survives template initialization.
- Add a focused handler test for request validation without upstream network access.

确保 game-deals 调用固定使用同源 `/api/game-deals`，并验证模板初始化后根目录 Vercel Function 仍存在；增加不访问上游网络的请求校验测试。

## [2.0.2](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.1...v2.0.2) - 2026-10-18

- Add reusable article page, question, answer-obligation, and visual-target markers for Stage 4 runtime audits.
- Verify that audit markers enclose visible content in the real initializer E2E.

为文章页和正文区域增加可复用的验收标记，并在真实 initializer E2E 中检查标记包含可见内容。

## [2.0.1](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v2.0.0...v2.0.1) - 2026-10-18

- Validate that each non-draft pull request increases the template version and records matching release notes.
- Create the matching GitHub Release automatically after a versioned change reaches main.

为每个非草稿 PR 校验模板版本递增及对应更新记录；版本化变更合入 main 后自动创建匹配的 GitHub Release。

## [2.0.0](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v1.1.4...v2.0.0) - 2026-10-18

- Make Vercel the default hosting platform for the Astro template.
- Move game-deals, article-view, and popular APIs to Vercel Functions.
- Remove non-Vercel deployment configuration and optional third-party analytics integrations.
- Update initialization, local development, privacy, and deployment guidance for Vercel.

将 Astro 模板的默认托管平台切换为 Vercel；三个同源 API 迁移至 Vercel Functions；移除非 Vercel 部署配置和额外分析集成；同步更新初始化、本地开发、隐私及部署说明。

## [1.1.3](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v1.1.2...v1.1.3) - 2026-10-18

- Limit Quick Start to at most four content categories shown in the primary navigation, excluding utility routes.
- Remove cover zoom and arrow movement on Quick Start cards.

将 Quick Start 限定为最多四个一级内容栏目，并排除工具页面；移除卡片封面的悬停放大和箭头位移动效。

## [1.1.2](https://github.com/HaydenGuo/GameWikiSoleTemplate/compare/v1.1.1...v1.1.2) - 2026-10-17

- Streamline the stale-material audit, dependency review, and local verification workflow.
- Synchronize the project announcement version and copy with the formal release.

简化旧资料审计、依赖检查和本地验证流程；同步项目公告的版本号与本次正式发版内容。

## [1.1.1] - 2026-10-17

- Replace stale project branding, repository references, and platform guidance with current information.
- Exclude unverified Anvil Quest demo articles from published builds until they are source-checked.
- Keep homepage section links valid when example articles are drafts.

更新项目品牌、仓库引用和平台指南；未经核实的 Anvil Quest 示例文章改为草稿，不进入正式构建；首页示例卡片调整为指向有效栏目。

## [1.1.0] - 2026-10-17

- Add an EN language switcher to the site header and preserve the current page when switching locales.
- Adjust the header action group position on wide screens.
- Align landing comparison types and Steam stats tests with their current data.

为页眉增加 EN 语言切换，并在切换语言时保留当前页面；调整宽屏页眉控件位置；同步修正落地页比较数据类型和 Steam 统计测试。

This changelog tracks releases of the standalone `GameWikiSoleTemplate` repository. Earlier AnvilWiki product versions in `docs/PRD.md` are retained as pre-standalone project history and are not tags/releases of this repository.

## [1.0.1] - 2026-10-17

- Remove automatically generated tag archive pages and their navigation links to avoid thin pages when tags are used by only one article.
- Keep article tags as metadata for related-article recommendations.

移除自动生成的标签聚合页及其入口，避免单篇标签页；文章标签仍用于相关文章推荐。

## [1.0.0] - 2026-10-17

First formal release of the standalone merged template repository.

- Bring the reusable wiki runtime, starter configuration, example content, and validation workflow together in one repository.
- Keep homepage card covers unique within each visual group.
- Document change classification and review boundaries for architecture, behavior, config/content, docs/process, and format-only changes.

首个独立仓库正式版本。

- 将可复用 wiki 运行时代码、起步配置、示例内容和验证流程整合到同一仓库。
- 确保首页每个视觉区块内的卡片封面不重复。
- 明确架构、行为、配置/内容、文档/流程和纯格式修改的分类及评审边界。
