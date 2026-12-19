# 页面布局和组件覆盖

直接编辑 `src/config/widget-design.json`，例如：

```json
{
  "layouts": { "home": "stacked", "category": "rows", "article": "right-rail" },
  "components": { "QuickStart": "panel", "ArticleCover": "framed", "TableOfContents": "panel" }
}
```

只填需要替换的键。`{}` 保持原站；省略某键或设为 `"default"` 即恢复该位置的原实现。配置文件保留在仓库中，独立于 `wiki-design.json` 的全站外观、`home-composition.json` 的模块顺序和原初始化参数。修改后重新构建；不在浏览器加载 JSON，不需要客户端脚本。旧版本须先升级到包含注册表和页面入口的版本。

| 页面 | 布局选择 | 组件覆盖及出现条件 |
|---|---|---|
| 首页 | `home: stacked` 将首屏文字和媒体上下排列，优先于 gameIdentity.hero；不改变模块顺序 | `QuickStart: panel` 为已有 start 模块加面板，不强制开启 start |
| 分类 | `category: rows` 每行一个条目，左图右文 | `ArticleCover: framed` 仅装饰分类卡片的封面和备用图，不改首页文章架 |
| 详情 | `article: right-rail` 桌面目录移到正文右边，宽屏保留广告栏，手机仍可折叠 | `TableOfContents: panel` 为桌面及手机目录加面板；没有 H2/H3 时不输出空面板 |

三项布局和三个组件可独立选择。布局在已有页面容器输出 `data-widget-layout`，组件输出 `data-widget="组件名:变体"`；默认不输出。SSR 仍由原页面提供 H1、链接、正文、锚点、语言与结构化数据。空分类、关闭的模块及无目录文章不凭空产生内容。

## 扩展与验收

`src/lib/widget-registry.ts` 导出 `widgetRegistry`、`WidgetDesign` 和纯函数 `parseWidgetDesign(raw)`。未知键、跨槽变体、文件路径、空值和错误类型在构建时抛出 `Widget design:` 错误，不静默吞掉拼写错误。`src/themes/design.ts` 只读取并校验一次。维护者新增变体时，把名称加入白名单，在所属页面静态导入 Astro 实现并传给 `resolveWidget`。沿用 `ComponentProps<typeof Default>`，直接导入原件而不是递归调用覆盖入口。不要将 JSON 值拼接成 import 路径。

运行 `pnpm test`、`pnpm check:fast` 和 `pnpm gefei:check`。分别用 `{}`、上例及只覆盖一个键构建，比较原版和迁移 HTML 的标记、链接与标题；桌面核对首屏单列、分类图文行、正文右侧目录，手机检查溢出与目录折叠。恢复默认后不应残留覆盖标记。

## 来源与许可

参考 [Starlight 组件默认值表](https://github.com/withastro/starlight/blob/38ba094af1d8ce0568a3c4ebe75d30bb953e251b/packages/starlight/src/schemas/components.ts) 和 [页面组件入口](https://github.com/withastro/starlight/blob/38ba094af1d8ce0568a3c4ebe75d30bb953e251b/packages/starlight/src/components/Page.astro)，[MIT，Astro contributors](https://github.com/withastro/starlight/blob/38ba094af1d8ce0568a3c4ebe75d30bb953e251b/LICENSE)。仅借鉴具名覆盖与默认实现的分离方式；本项目使用固定变体和本地静态导入，未复制上游代码或引入其依赖、样式及素材。既有组件来源见 [组件清单](component-sources.md)。


## 1.4.0 扩展：顶栏与数据库/Wiki 内页变体（源自 9 站实抓拆解）

- **顶栏组件 `components.SiteHeader`**：`glass-bar`（自适应深/浅磨砂吸顶+搜索）、`compact-db`（54px 高密度工具顶栏）、`ink-brand`（主题实色描边栏）。
- **分类页布局 `layouts.category`**：新增 `db-catalog`（带数量胶囊 Tab、筛选输入、卡片/表格双视图切换，SSR 链接全保留）。
- **详情页布局 `layouts.article`**：新增 `wiki-rail`（右侧常驻折叠 Wiki 分类目录树 + Sticky TOC）。
- **可视化画廊**：「看着调用」请直接打开 [docs/module-gallery.html](module-gallery.html) 与升级后的 [docs/home-composer.html](home-composer.html)。
