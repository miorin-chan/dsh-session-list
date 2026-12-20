# 会话列表的插件接入清单

需要控制整行点击、选中项和顶部分区时，使用[完整浏览区](README.md#如何接管和归还列表)。
只读取目录或调用可选服务时，直接引入相应子入口。
仅给会话行加内容时，在 DSH 注册原生行插槽即可。三种方式都允许插件单独安装和停用。
插件包各自携带所需代码，服务与插槽只在提供方启用时存在。

## 工作区中的使用方

面向 DSH `0.3.0-rc.4`，下表中 3 个插件使用完整浏览区，9 个直接使用无界面子入口，2 个通过原生扩展协作。
表中的插件名省去 `@miorin/dsh-`，子入口省去 `@miorin/dsh-session-list/`。

| 插件 | 入口 | 复用范围与保留的行为 |
| --- | --- | --- |
| 常驻会话 `watched-sessions` | 主入口、`catalog`、`attention`、`drafts`、`preferences` | 顶部常驻区和普通列表共用活动判定及切换顺序。常驻顺序、拖拽、计时、默认视图仍由插件管理。 |
| 查看归档会话 `archived-session-viewer` | 主入口、`archive`、`catalog` | 单独启用时提供列表。同时启用常驻时交出列表，继续提供只读面板和最终权限检查。 |
| ACP `acp-agents` | 主入口 | 提供本地对话摘要、选择与操作。接管完成后转向原生目标并保留原件入口。 |
| 会话列表视图 `session-list-toggle` | `scope`、`catalog`、`attention`、`drafts`、`preferences` | 从当前列表取得排除集、归档目标、ACP 行归组与活动标志。独立管理普通行的计数、三态视图和分页。 |
| 工作区切换 `workspace-switcher` | `catalog`、`attention`、`search`、`archive` | 弹窗沿用自己的分组、排序和快捷键。正文和旧标题并行搜索，归档只在面板接手后关闭弹窗。 |
| 引用到新对话 `session-mention` | `catalog`、`archive` | 归档的正反向链接都跟随读取及订阅授权。手动引用普通草稿的规则不变。 |
| 合起侧栏会话状态 `collapsed-sidebar-status` | `catalog`、`attention`、`preferences` | 按完整目录单次统计。子代理活动归入父会话，常驻摘要独立，隐藏某组后仍可归入下一组。 |
| 工作区标题标签 `workspace-title-badge` | `scope` | 跟随分组和归档筛选。完整实时快照可用时停止轮询，缺失字段才从原生视图偏好回读。 |
| 会话标题历史 `session-title-history` | `search` | 提供旧标题查询。客户端核对返回值协议，Host 校验归档范围，索引和 HTTP 接口仍由插件维护。 |
| 版本工作台 `repo-atelier` | `catalog` | 目录就绪后，返回会话和最近活动排序排除侧边会话与子代理。保留当前、非空、空白和工作区的回退次序。 |
| 模型预设 `model-presets` | `catalog` | 最近使用统计保留 50 个非空主对话的窗口。团队按钮另查实时子代理状态，目录未到时保留原有行为。 |
| 配置模块化改良计划 `atlas-profile` | `preferences` | 只在应用场景设置时写入「隐藏普通列表」和「点击计数打开快捷搜索」两项设备偏好。同页通知使用原存储键。 |
| 会话草稿 `session-draft` | 原生行首及 `sessionDraftIndicators` | 行首铅笔让位于计划任务标记。常驻区和普通区按同一份草稿编号集合保留需关注项。 |
| 会话工作区副标题 `session-workspace-label` | 原生行尾与悬浮插槽 | 保留原生视图存储和工作区语言。仅普通平铺行显示副标题，常驻区不重复显示。 |

## 选择子入口

```ts
import { isListedSession } from '@miorin/dsh-session-list/catalog'
import { requestArchive } from '@miorin/dsh-session-list/archive'

// 归档选择器已取得工作区归档集合和会话目录。
if (archived.has(id) && isListedSession(sessions.byId[id]) && requestArchive(ctx, id) === true) {
  closePicker()
}
```

- [目录](../src/catalog.ts)的 `hasSessionRow` 排除缺失项、侧边会话和子代理，`isListedSession` 还排除空白会话。
  `mainSessionId` 表示实际打开的会话，`mainRowId` 沿父链寻找可选中的独立行。
  归档集合来自工作区，调用方决定范围。
- [活动](../src/attention.ts)区分会话自身与子代理运行，实时状态优先于目录。
  草稿、待处理、运行和未读都可触发活动计数。置顶或当前选中只保留可见性。
  归档仅因当前查看而保留，查看不增加活动数。
- [归档](../src/archive-service.ts)每次打开时查找服务。
  同步 `true` 才表示接手，`false` 表示拒绝该目标，`undefined` 表示当前服务不可用。
  仅跳转的调用方可使用只提供 `open` 的旧服务。
  完整浏览区还要求 `viewing` 和 `viewLabel`，以同步选中行、悬浮提示和读屏文案。
  列表的只读操作和双向引用核对 `session/events` 和 `session/follow`，最终授权仍由面板检查。
- [列表快照](../src/scope.ts)只跟随当前 `sidebar.workspaces` 登记。
  `localRows` 面向普通区筛选，不提供可调用原生 API 的会话编号。
  仅需要原生会话的插件继续读取原生目录。窄栏或原生列表没有快照时，不应沿用上一个提供方的排除集。
  [设备偏好](../src/preferences.ts)保留两个既有的 v1 键和三态视图的轮换顺序，不保存当前列表状态。
- [搜索](../src/sidebar-search.ts)把侧栏的 `default`、`show`、`only` 分别映射到 `unarchived`、`all`、`archived`。
  旧标题不可用时保留本地与正文结果。
  不同来源命中同一会话时保留先到位置，合并摘要。
- [草稿](../src/drafts.ts)在启停时订阅或移除可选服务。
  服务只公布编号，列表不读取输入内容。

## 其余插件的边界

- 后台任务和便笺各有归档交互限制。
  审批、提问、活动汇总等面板按待办项组织，不继承会话列表的排除集和计数。
- 归档后留在工作区、自动置顶、会话回退等依赖实际操作或完整会话关系。
  列表行与实际主视图可能指向不同会话。
- 工作区文件、侧栏布局、品牌和手势插件关心目录或布局位置。
  它们可以继续使用原生控件和标记，不需要引入会话筛选。
- 12 个 Atlas 目录包括 9 个专题聚合包、总管理卡、开发工具与场景设置。
  只有场景设置直接读写上述设备偏好。
  聚合包按清单装配成员，`link:` 指向本地构建，固定版本仍使用相应发布包。
  更新共享库不会自动更新这些版本。
- 其他预设、输入、声音、投屏、工具、插件管理等项目没有同义的列表操作。
  仅使用会话编号或持有会话引用无需引入此包。

## 新接入的核对方法

1. 在 `devDependencies` 中链接共享包，按[源码构建步骤](README.md#构建与升级检查)准备依赖。
   只引入用到的子路径。
2. 每个插件保留自己的副作用、界面和存储。运行时协作用宿主插槽或可选服务。
   检查停用、重新启用和权限撤销。
3. 对照原生行测试普通、空白、子代理、侧边和归档会话。
   若只消费轻量入口，检查打包产物没有浏览区样式和共享包裸导入。
4. 运行单仓回归与 `test:clients`，再核对发布包的运行文件与许可。
   直接使用方随包保留共享包的 MIT 许可。
   完整浏览区还需要 DeepSeek 和 clsx 的许可。
