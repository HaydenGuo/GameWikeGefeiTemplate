# Deploy to GeFeiSites & Cloudflare Pages

GameWikeGefeiTemplate uses a static-first Astro build exported to GeFeiSites (Cloudflare Workers) and Cloudflare Pages Functions (`functions/api/*`) for optional same-origin APIs.

## Option 1: GeFeiSites (Default)

1. Run `pnpm build` (generates `dist/` and `gefeisites/export/`).
2. Run `pnpm check-seo` to catch heading skips, leaked metadata, or missing `alt` attributes.
3. Run `pnpm gefei:ship-fast -- --site your-domain.wiki --endpoint <mcp-endpoint>` (or `node gefeisites/cli.mjs ship ... --pure-engine`) to sync and publish.

## Option 2: Cloudflare Pages

1. Connect your repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Set **Build command** to `pnpm build` and **Build output directory** to `dist`.
3. Add `NODE_VERSION=22` and `SITE_URL=https://your-domain.wiki` in **Settings → Environment variables**.
4. Use `pnpm dev:cf` (`npx wrangler pages dev dist`) locally to test `functions/api/*`.
