# GameWikeGefeiTemplate

## 当前任务与样式要求

本仓库将 GameWikiSoleTemplate 迁移到哥飞引擎，供后续游戏站直接复用。用户明确要求迁移复刻。原模板的实际渲染页面是样式基准。

开发沿用 `src/`、`public/`、`scripts/`、`functions/api/` 中的原代码。游戏配置、导航、首页文案和文章继续在原入口维护。新增迁移代码放在 `gefeisites/`。

改动前读 README、`gefeisites/README.md` 和问题记录。保留他人改动，在任务分支工作，提交前核对完整 diff。

## 迁移约定

1. 原 DOM、组件层级、class、CSS、字体、宽度、间距、图片和脚本作为迁移源。需要改变样式时，以用户明确交办的范围为准。
2. `pnpm build` 先构建原 Astro 网站和 Pagefind，再调用迁移导出器。维护原组件与配置后重新构建，导出结果由脚本生成。
3. 导出保留正文、样式头、html/body 属性及文档尾部。原模板部分脚本位于 `</html>` 之后，也要完整保留。
4. 哥飞引擎负责页面和 SEO 元数据。`{{@head}}`、`{{@content}}` 与 `{{@body_end}}` 保留为系统插槽。
5. 静态资源 Worker 负责原 `_astro`、图片、字体、Pagefind JS/WASM/索引。HTML、robots、sitemap、RSS 等请求交给引擎。
6. 写入引擎前读实际 `get_guide` 和 `get_site`。主题与页面附带读取版本，保留 `.gefei/state/`，远端冲突先读回合并。
7. 令牌使用进程环境或已有凭据管理器。引擎源码沿授权位置保存。
8. 游戏站换身份、图和内容时保留原版展示方式，正文事实与来源单独核验。

## 验证

- **轻量快验（局部样式/文案/单篇文章）**：`pnpm check:fast`（`pnpm build && pnpm check-seo`），涉及 `/api/*` 时配合 `pnpm dev:cf` 本地核验动态态；快速直发可用 `pnpm gefei:ship-fast` 或 `pnpm deploy:cf`。
- **全量门禁（公共布局、路由、构建脚本或正式发版）**：

```powershell
pnpm check:fast
pnpm check-content
pnpm gefei:check
pnpm gefei:test
pnpm test
```

全局样式唯一真相源为 `src/styles/globals.css` 与 `src/styles/theme-tokens.css`（不再内联冗余 `generated.css`）；Hero 背景图通过 `src/assets/branding/hero-backdrop.webp` 自动输出内容哈希路径。

样式与布局变更还须运行原版和迁移版预览，按 `gefeisites/tests/visual-parity.cjs` 对照首页、分类页和文章页的桌面及移动端截图。报告原始像素差、感知差阈值和交互结果。

原 Astro 内容、初始化和部署资料见 `docs/`。按实际改动运行相应检查，区分本地构建、截图对照、引擎写入、GitHub 发布和正式站点发布。
