# Deploy to GeFeiSites & Cloudflare Pages

GameWikeGefeiTemplate uses a static-first Astro build exported to GeFeiSites (Cloudflare Workers) and Cloudflare Pages Functions (`functions/api/*`) for optional same-origin APIs.

## Fast Publish Shortcuts

| Scenario | Recommended Command | Typical Time |
| :--- | :--- | :--- |
| Small copy/style/content edit (fast local gate) | `pnpm check:fast` (`pnpm build && pnpm check-seo`) | ~15s |
| Local preview including Cloudflare Pages Functions (`/api/*`) | `pnpm dev:cf` (`npx wrangler pages dev dist`) | Instant |
| GeFeiSites incremental publish (default for game sites) | `pnpm gefei:ship-fast -- --site your-domain.wiki --endpoint <mcp-endpoint>` | 1–2 min |
| Cloudflare Pages direct preview/deploy (skips GitHub Actions queue) | `pnpm deploy:cf` (or `npx wrangler pages deploy dist --project-name=<project>`) | ~20s |
| Cloudflare Pages Git auto-deploy | Push / merge to `main` after `pnpm check:fast` | ~40s |

## Option 1: GeFeiSites (Default)

1. Run `pnpm check:fast` (builds `dist/`, generates `gefeisites/export/`, and verifies SEO HTML gates).
2. Run `pnpm gefei:ship-fast -- --site your-domain.wiki --endpoint <mcp-endpoint>` (or `node gefeisites/cli.mjs ship ... --pure-engine`) to sync only changed pages and publish.

## Option 2: Cloudflare Pages

1. Connect your repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Set **Build command** to `pnpm build` and **Build output directory** to `dist`.
3. Add `NODE_VERSION=24` and `SITE_URL=https://your-domain.wiki` in **Settings → Environment variables**.
4. Use `pnpm dev:cf` locally whenever testing `functions/api/*` (such as live Steam stats on `/api/game-deals`) so dynamic states are verified before pushing.
5. For instant preview uploads without waiting on GitHub Actions, run `pnpm deploy:cf`.

## Tiered Verification Guide

- **Small edits (copy, CSS tokens, single article/component)**: Run `pnpm check:fast` plus the single relevant Vitest file (e.g. `pnpm vitest run tests/theme-tokens.test.ts`).
- **Shared layout, routing, build scripts, or template releases**: Run the full suite (`pnpm check:fast && pnpm check-content && pnpm gefei:check && pnpm gefei:test && pnpm test`).
