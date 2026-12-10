# 原模板迁移到哥飞引擎

迁移源为 GameWikiSoleTemplate 提交 `87b18c91c3ae5948f24e787890976cf69c45cd4d`。页面继续由原 Astro 源码生成，导出器将原页面装入哥飞引擎的模板和页面数据。

## 文件与数据

| 文件 | 用途 |
| --- | --- |
| `export.mjs` | 从原 `dist/` 提取页面、日期元数据、样式头和文档尾部 |
| `export/pages.json` | 27 个页面的 TDH、类型、发布/修改日期、原始 HTML 和来源哈希 |
| `export/search-index.json` | 纯引擎模式用的轻量全站搜索索引（上传到 `/_d/search/index`） |
| `export/theme/` | 引擎 layout、页面槽和 404 模板 |
| `export/asset-paths.json` | 原版静态资源路由清单 |
| `cli.mjs` | 预检、迁入、并发/增量导入、路由生成、体检、跳转、一键发版与 A/B 实验 |
| `lib/import.mjs` | 并发增量素材上传、`--fast` 本地哈希免读、`--pure-engine` 无 Worker 模式 |
| `lib/preflight.mjs` | T=0 前置排雷（DoH 查 DS/NS、站点冲突、老站 sitemap 自动抓取） |
| `lib/ship.mjs` | 一键端到端发版（自动建站、导入、按需部署 Worker、sitemap 301 与上线收口） |
| `lib/migrate.mjs` | 零 LLM 确定性老站迁入（配置、MDX 内容、资源与 locale 深合并） |
| `lib/launch.mjs` | 全 MCP `check` 翻页体检、`redirect_check`/`redirect_put` 与 `launch` 上线编排 |
| `worker.mjs`、`wrangler.jsonc` | 原静态资源与引擎页面的同域分流 |
| `tests/visual-parity.cjs` | 参数化桌面和移动端截图对照、破图/溢出与交互检查 |
| `tests/verify-health.cjs` | 参数化无头浏览器全站健康验收（状态码、破图、溢出、标题、canonical） |

原样式、DOM、图片路径、srcset、内联脚本和模块脚本直接复用。导出器移交 title、description、canonical、图标和结构化数据给引擎生成，展示相关的 style、link、script 仍按原顺序保留。

原构建中部分脚本位于 `</html>` 之后。`document_tail` 保存这段内容，迁移版在相同位置输出。源码与迁移输出的正文、样式头、尾部及 html/body 属性共同参与核对。

## 原版与迁移版预览

```powershell
pnpm build
node gefeisites/cli.mjs check
node --test gefeisites/tests/*.test.mjs
node gefeisites/cli.mjs preview --original --port 4337
```

另开进程运行迁移版。

```powershell
node gefeisites/cli.mjs preview --port 4336
```

截图测试使用已有的 Playwright、pngjs 和 pixelmatch。可通过 `PLAYWRIGHT_MODULE`、`PNG_MODULE`、`PIXELMATCH_MODULE` 指定模块路径，`BROWSER_EXECUTABLE` 指定浏览器，随后运行 `node gefeisites/tests/visual-parity.cjs`。

测试固定轮播时钟，对两版使用同一份外部视频缩略图响应，统一数据接口的测试状态。报告同时保存严格像素差与 pixelmatch 感知差，阈值 0.1。输出位于 `.gefei/parity/`。

本机已有获许可的引擎源码时，可设置 `GEFEISITES_RENDERER` 指向 `src/core/template.ts`，增加原生解析器对照。未设置时该项标为 skipped。

## 导入引擎页面

CLI 从进程环境读取 `GEFEISITES_MCP_URL` 与 `GEFEISITES_MCP_TOKEN`。Hub 可复用共享 `gefeisites` Skill 中的 Infisical 接入方式。

```powershell
node gefeisites/cli.mjs import --site your-game.example
node gefeisites/cli.mjs import --site your-game.example --write --concurrency 6
node gefeisites/cli.mjs import --site your-game.example --write --status ready
node gefeisites/cli.mjs import --site your-game.example --write --only /,/guides/beginner-guide/
```

先解析固定站点 ID，读取主题 SHA 和页面 updated_at。写入时并发上传原品牌源与默认 1200×630 分享图 SVG、更新站名与共享配置，按版本并发写主题，再并发写页面并读回；`McpClient` 对 429/502/503/504 与瞬时网络错误自动指数退避重试。新页面使用 draft，已有页面保留当前发布状态。状态保存在 `.gefei/state/`，重跑复用素材与品牌哈希并跳过相同内容；Windows 下若未设 `GEFEISITES_MCP_TOKEN`，可通过 `--endpoint`（或 `GEFEISITES_MCP_URL`）配合本机 Infisical 自动读令牌。

## 老站确定性迁入、预检、跳转与一键上线

```powershell
# 0. T=0 前置排雷（查 DNSSEC DS / NS / 冲突站点，迁站时自动抓取旧 sitemap 到 old-urls.txt）
pnpm gefei:preflight -- --domain your-game.example --migrate --out-urls old-urls.txt

# 1. 从老仓库一步迁入配置、MDX 内容、图片和深合并 locale（或新站用 pnpm apply-template -- --config site-brief.json）
pnpm gefei:migrate -- --from D:/path/to/legacy-repo --domain your-game.example --name your-game-wiki

# 2. 构建导出并校验
pnpm build
pnpm gefei:check

# 3. 一键发版（自动建站、并发导入、按需部署按域名隔离的 Asset Worker、补 sitemap 301、绑定域名/PVUV/发布/IndexNow）
#    不含 3D .glb/WASM 的轻量站可加 --pure-engine 彻底跳过独立 Worker 部署
pnpm gefei:ship -- --site your-game.example --apply --create --migrate --urls-file old-urls.txt --bind-domain --pvuv --email-to you@gmail.com --inbox --publish --indexnow

# 4. 日常小改秒级热更（仅同步本地哈希变化的页面）
pnpm gefei:import -- --site your-game.example --write --status ready --fast

# 5. PVUV 与 A/B 自适应测试（默认按路径选 homepage_nav_click / wiki_deep_read 为 goal，支持轻量 ab_css / ab_patch 覆盖）
pnpm gefei:ab -- create --site your-game.example --key hero_cta --path / --hypothesis "更明确的主 CTA 提升导航点击"
pnpm gefei:ab -- arm --site your-game.example --key hero_cta --arm variant_b --patch-file ab-variant.json --note "调整主按钮文案与配色"
pnpm gefei:ab -- report --site your-game.example --key hero_cta --period 7d
pnpm gefei:ab -- end --site your-game.example --key hero_cta --result "variant_b 胜出"

# 6. 参数化无头浏览器健康检查
pnpm gefei:verify -- --base-url http://127.0.0.1:4336 --check-canonical
```

首页使用 `kind: page`，指定 `page.html`。文章沿原页面类型使用 `post`。原 HTML 通过 `content.html` 输出，样式头与尾部分别放在 `content.source_head` 和 `content.document_tail`。

## 配套静态资源 Worker

哥飞引擎的素材接口支持图片和字体，原模板的模块脚本、Pagefind WASM 与搜索索引需要静态资源入口。因此复用原 `dist/`，通过 Worker 的静态资源绑定提供。

1. 修改 `wrangler.jsonc` 的 Worker 名称，并把 `GEFEISITES` service 设为实际引擎 Worker 名。
2. 从仓库根目录构建。用已有 Wrangler 工具部署该配置，ASSETS 指向 `dist/`。
3. 运行 `pnpm gefei:routes --site your-game.example`，生成 `.gefei/wrangler-assets.json`。用已有 Wrangler 部署该配置。生成的路由仅覆盖实际静态资源目录和根目录文件，主域名与 www 的 HTML、robots、sitemap 等继续交给引擎自定义域。Cloudflare 区域名默认与站点主机名相同；子域名建站使用 `--zone example.com` 指定实际父区域。引擎将接管整个主机名的 Worker 路由视为域名未就绪，正式接管前须核对旧路由与新资源配置。
4. 引擎 `preview`、`check` 后按站长交办发布。从正式域名核对页面、图片、搜索、目录、深浅色与 AMOLED 切换。

原 Vercel 数据接口代码保留在 `api/`，Steam、优惠和 Popular 等动态数据仍须在具体站点接入对应后端。模板的原始加载、失败及重试界面一并保留。配套 Worker 在本轮完成路由测试，正式域名、服务绑定和后端数据由具体建站任务验收。

导出器为隐私、条款、版权及退款页生成 legal 类型，并设置 trailing_slash=true，沿用 Astro 目录式 URL。旧站 sitemap 地址的 301 在具体迁移时按旧入口清单配置。引擎原生渲染测试需要 `GEFEISITES_RENDERER` 指向当前获许可的 `src/core/template.ts`；本地对照输出与真实站点发布分别保留验证结果。

## 来源

原模板及 MIT 许可见仓库根说明。引擎契约核对于 2026-12-06，版本为 `2026-12-04 / 1b383a8`。本仓库维护网站与迁移代码。
