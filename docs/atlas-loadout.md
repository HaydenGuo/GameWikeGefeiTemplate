# AtlasMap 与 LoadoutCompare

在 MDX 正文中使用。若文章渲染器已注入同名组件，省略 import。示例图片需替换成站内自有或已授权的原图路径；示例数据不是游戏事实。

```mdx
import AtlasMap from '~/components/mdx/AtlasMap.astro';
import LoadoutCompare from '~/components/mdx/LoadoutCompare.astro';

<AtlasMap id="north" title="北境地图" image="/images/north.webp" alt="北境河道由西向东，南岸有一座桥"
  labels={{ locations: '地点', back: '返回地图' }}
  points={[
    { id: 'camp', name: '营地', x: 24, y: 36, description: '沿河岸向西走。' },
    { id: 'bridge', name: '石桥', x: 61.5, y: 74 }
  ]} />

[前往营地说明](#north-camp)

<LoadoutCompare id="builds" title="职业配装"
  labels={{ first: '职业一', second: '职业二', slot: '部位', all: '显示全部', missing: '未列出' }}
  loadouts={[
    { id: 'guard', name: '守卫', gear: { 武器: '长剑', 护甲: '重甲' } },
    { id: 'scout', name: '斥候', gear: { 武器: '短弓', 护甲: '皮甲' } },
    { id: 'mage', name: '法师', gear: { 武器: '法杖', 饰品: '戒指' } }
  ]} />
```

- 两组件的 `id`、地点和配装 ID 均以 ASCII 字母或数字开头，后续可含字母、数字、下划线和短横线。组件内不允许重复 ID。作者须保证页面上的组件 ID 和拼出的地点锚点不重名。翻译时保留 ID，翻译标题、名称、说明、替代文本、装备键值和 labels。labels 逐项回退英文，正文直接输出纯文本。
- 地图至少一个点。`image` 为以单个 `/` 开头的本地图片路径（avif/webp/png/jpeg/jpg/gif/svg；不含空格、参数或穿越路径），不验证文件是否存在或版权。`x`、`y` 是从左上角起向右、向下的百分数，闭区间 0–100，允许小数。图像等比缩放，不裁切。按图钉跳到 `#地图id-地点id`，点列表名称返回 `#地图id`。小屏可能出现密集标记重叠，列表保留全部坐标；密集区域建议拆成局部图。
- 至少两套配装，`gear` 为非空的部位名到装备名的字符串对象。部位取并集，按首次出现顺序排列，缺项使用 `missing`，不代表无法装备。无脚本时直接阅读完整表格；启用后默认对比前两套，选中相同职业时另一栏自动切换，按“显示全部”可在全表与双栏间切换。窄屏可在表内横向滚动，首列固定。
- 非法坐标、重复项、空名称等会中止渲染。运行 `pnpm exec vitest run tests/atlas-loadout.test.ts` 检查输入与静态输出契约。浏览器另验：关闭脚本检查列表、锚点和全表；开启后在窄屏切换三套装备并还原，核对列头与值、同页多实例隔离及键盘焦点。
