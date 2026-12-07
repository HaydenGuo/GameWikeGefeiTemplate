# GameWikeGefeiTemplate

将 GameWikiSoleTemplate 原样迁移到哥飞引擎的游戏站模板。后续游戏站直接以这个仓库为样式基准开发。

原 Astro 组件、DOM、CSS、图片、字体、导航和浏览器交互作为迁移源。构建后自动导出引擎页面数据，哥飞引擎承载页面和 SEO，配套静态 Worker 承载原始脚本、样式、图片及 Pagefind 搜索资源。

![原模板迁移预览](gefeisites/preview/home.webp)

[文章页预览](gefeisites/preview/article.webp)

## 本地开发

使用 Node.js 22+ 和 pnpm 11.25.0。

```powershell
git clone https://github.com/HaydenGuo/GameWikeGefeiTemplate.git
Set-Location GameWikeGefeiTemplate
pnpm install --frozen-lockfile
pnpm dev
```

沿原模板的配置与内容入口换游戏，保留原版布局。

| 入口 | 用途 |
| --- | --- |
| `src/config/site.ts` | 游戏身份、域名、官方链接 |
| `src/config/navigation.ts` | 原版导航结构与分类 |
| `src/locales/en.json` | 首页区块及界面文案 |
| `src/content/wiki/` | 游戏文章及来源 |
| `src/assets/`、`public/` | 原版素材和品牌图 |
| [gefeisites/README.md](gefeisites/README.md) | 迁移、导入及资源 Worker |
| [AGENTS.md](AGENTS.md) | 迁移复刻与后续开发约定 |
| [问题记录.md](问题记录.md) | 问题、修复和验证 |

## 构建与对照

```powershell
pnpm build
pnpm gefei:check
node gefeisites/cli.mjs preview --original --port 4337
```

迁移预览另开进程运行。

```powershell
pnpm gefei:check
pnpm gefei:test
pnpm gefei:preview
```

原版预览在 `http://127.0.0.1:4337`，迁移预览在 `http://127.0.0.1:4336`。页面数据和主题导出到 `gefeisites/export/`，原版静态资源在 `dist/`。

## 接入哥飞引擎

先准备目标引擎站点，通过自己的凭据管理工具注入 `GEFEISITES_MCP_URL` 和 `GEFEISITES_MCP_TOKEN`，再查看导入清单和写入草稿。

```powershell
node gefeisites/cli.mjs import --site your-game.example
node gefeisites/cli.mjs import --site your-game.example --write
```

静态资源 Worker 的配置入口为 `gefeisites/wrangler.jsonc`。它将原 `_astro`、图片及 Pagefind 请求交给静态资源，页面与 SEO 请求交给哥飞引擎服务绑定。具体站点的 Worker 名称、域名路由、数据接口和发布在建站时配置并验收。

## 后续开发启动语

> 使用 HaydenGuo/GameWikeGefeiTemplate 为【游戏名称】开发【域名】。按原模板迁移复刻，沿用组件、布局、字体、尺寸、图片展示和交互方式，替换游戏身份、素材与内容。按 README 构建、对照并导入哥飞引擎，完成预览与体检后按我的发布要求继续。

## 分层场景与立体卡片

首页 `home.hero.scene` 配置开启场景首屏，`image` 指向场景背景，`emblem` 指向透明品牌图。当前复用已有场景素材及品牌徽记，通过 CSS 透视实现前后景、悬浮光圈、粒子与鼠标高光。`enabled: false` 恢复原封面或视频入口。

Quick Start 卡片共享鼠标倾斜和图文错层效果。触屏保留静态层次，减少动态效果模式关闭空间运动，循环动画在离开视口或页面不可见时暂停。验证脚本为 `gefeisites/tests/scene-motion.cjs`。

## 来源与验收

- 来源为 GameWikiSoleTemplate，下载提交 `87b18c91c3ae5948f24e787890976cf69c45cd4d`。许可沿用 MIT。 [来源仓库](https://github.com/HaydenGuo/GameWikiSoleTemplate)、[LICENSE](LICENSE)
- 26 个页面和 404 的正文、样式头、根节点属性及尾部脚本按原构建结果逐项核对。原始 CSS 和资源文件直接复用。
- 首页、分类页和文章页各检查桌面与移动端，共 6 组截图对照。测试记录保留原始像素差及 pixelmatch 感知差，阈值为 0.1，用于处理图片解码和抗锯齿噪声。
- 本轮交付为 GitHub 模板、迁移导出器、草稿导入器和静态资源 Worker。真实站点的引擎草稿、域名、统计和原数据接口在具体游戏项目中验收。
