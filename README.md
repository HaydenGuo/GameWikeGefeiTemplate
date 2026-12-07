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

## 装备、地图和文章交互

![装备与地图交互预览](gefeisites/preview/interactive.webp)

`src/locales/en.json` 中的 `home.interactiveShowcase` 控制首页装备与地图展示。总开关和 `equipment.enabled`、`map.enabled` 可以分别配置。装备通过 `models` 设置名称、GLB 地址和静态封面，地图通过 `image` 与 `locations` 设置底图、坐标、说明和站内链接。

装备展示采用 Three.js，进入视口附近才加载渲染脚本和模型。支持鼠标与触摸拖动、方向键旋转、缩放、复位、自动旋转和模型切换。离屏、后台、加载及错误状态暂停循环，减少动态效果模式默认关闭自动旋转。模型请求失败可以重试，WebGL 不可用时显示可切换的静态封面。当前渲染模块 gzip 约 164 KB，两件 GLB 各约 52–54 KB。

模板附带原创演示剑、斧、静态封面和示意地形图，按本仓库 MIT 许可复用。模型生成器为 `scripts/generate-demo-models.mjs`。演示地图的地点链接用于展示组件交互，具体游戏开发时更换为核实后的地图和地点。

文章正文图片支持点击放大、缩放、前后切换、方向键和 Escape 退出，关闭后焦点回到原图片。`src/components/mdx/InteractiveFigure.astro` 支持步骤图片与可展开标注。完整用法见演示文章 `src/content/wiki/en/guides/interactive-template-demo.mdx`，预览路径为 `/guides/interactive-template-demo/`。界面标签在 `shared.articleMedia` 维护。

按钮加入短促光效，导航菜单展开采用空间过渡，减少动态效果模式关闭运动。交互验收脚本为 `gefeisites/tests/interactive-showcase.cjs`。迁移截图对照统一使用静态模型封面，并等待浏览器绘制，真实 GLB 与拖动操作由交互脚本单独验证。

## 来源与验收

- 来源为 GameWikiSoleTemplate，下载提交 `87b18c91c3ae5948f24e787890976cf69c45cd4d`。许可沿用 MIT。 [来源仓库](https://github.com/HaydenGuo/GameWikiSoleTemplate)、[LICENSE](LICENSE)
- 当前 27 个页面和 404 的正文、样式头、根节点属性及尾部脚本按 Astro 构建结果逐项核对，包含一篇交互演示文章。原始 CSS 和资源文件直接复用。
- 首页、分类页和文章页各检查桌面与移动端，共 6 组截图对照。测试记录保留原始像素差及 pixelmatch 感知差，阈值为 0.1，用于处理图片解码和抗锯齿噪声。
- 本轮交付为 GitHub 模板、迁移导出器、草稿导入器和静态资源 Worker。真实站点的引擎草稿、域名、统计和原数据接口在具体游戏项目中验收。
