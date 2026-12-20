# 共享会话列表接入说明

[产品设计](../DESIGN.md)说明启停组合与用户可见的行为。
[中文说明](../README.zh.md)和[英文说明](../README.md)介绍构建环境。
要接入插件，先查[使用方清单](ecosystem.md)，按需求选择浏览区、纯逻辑入口或原生行扩展。

## 如何接管和归还列表

常驻和归档分别打包，独立安装的插件可以使用不同的模块实例。
两者只通过宿主插槽和归档服务协调。
[挂载入口](../src/mount.tsx)从 `slots.entries('sidebar.workspaces')` 取出优先级为 0 的原生登记，
核对 `workspace` 语言空间、目录选择入口、`dsh.workspace.view.v5` 视图状态、操作和选择器。
复用原生状态与命令后，分组、手动排序和归档筛选在切换时继续生效。

`mountSessionList(ctx, options)` 返回清理函数。
两个调用方都传入内联样式和按当前语言读取的 `searchTimedOut()`。
[选项类型](../src/contract.ts)还按提供方区分两组参数。

| 提供方 | 输入 | 自己负责的状态 |
| --- | --- | --- |
| `watched`，优先级 −2 | `section` 和 `mountMenu` | 常驻编号和顺序、视图、草稿判据、拖拽、焦点与计时。 |
| `archive`，优先级 −1 | `viewer` | 只读主面板、权限检查、会话引用以及加载和重试。 |

原生登记持续存在。两个插件按优先级和私有子插槽声明识别对方，只有宿主选中的登记渲染组件。
原生登记更换时重新绑定。其他插件已优先占用浏览区或宿主接口不兼容时，撤回共享列表和附属菜单。
部分挂载失败会释放已经登记的资源，等新的宿主登记到来再试，避免自己的撤销通知触发无限重试。

## 数据边界

1. [顶部分区](../src/section.ts)在同一提供方内使用固定的 `useSection`。
   常驻分区传回内容、普通列表排除集、拖拽事件和搜索结果归属。
   归档单用空分区。
2. [归档服务](../src/archive.ts)由面板提供。
   归档列表直接持有该对象，常驻列表通过 Cordis 跟踪 `miorinArchivedSessionViewer`，在点击时重新查找。
   `open(id)` 同步返回是否接手，`viewing` 发布正在查看的编号或 `null`，`viewLabel()` 提供只读查看提示。
   归档行核对 `session/events` 和 `session/follow` 后，在原生悬浮卡片和读屏描述中使用同一提示。
   最终访问权限由面板再次检查。
3. [浏览区](../src/WorkspaceBrowser.tsx)用完整目录生成排序和搜索输入。
   只在隐藏归档时为列表派生一个临时副本，保留目标的归档标记，排除其他归档。
   原生行继续决定灰色外观、拖拽限制和操作区。目标可见时用原生 `onReveal` 滚动一次。
   自动展开和临时增加的可见行数不写入偏好，用户主动折叠仍生效。
4. [普通列表快照](../src/ordinary-list-scope.ts)由正在显示的浏览区发布。
   其他插件从 `slots.entriesOfSlot('sidebar.workspaces')[0]` 获取当前登记，通过 `inject()` 读取 `ordinaryListScope`。
   [订阅函数](../src/scope.ts)只跟随当前生效项，交接时释放旧订阅。
   快照包含 `excludedIds`、`archiveFilter`、`viewingArchiveId` 和 `groupBy`。
   旧版可以缺少后两项。分组变化也会更新快照。
   折叠成窄栏或卸载时清空快照。

## 行内扩展和搜索

宿主只允许浏览区渲染自己声明的子插槽。[行扩展](../src/row-slots.ts)为每个提供方声明四个私有列表，
名称为 `dsh-session-list.<role>.<原插槽名>`，分别承接行首、行尾、悬浮内容及快捷操作。
跟踪原插槽中每个标识的当前生效项，复用组件、语言、状态句柄和注入，按原顺序登记并随来源移除。
工作区副标题只用于普通单列表。计划任务标记优先于草稿，触屏保留取消置顶入口。
带子声明、选择器或特殊父级注入的扩展不自动转接，依赖原插槽名或独立 CSS 作用域的样式需要逐项核对。

[侧栏搜索](../src/sidebar-search.ts)同时查询原生正文和可选的 `sessionTitleHistorySearch`。
后者按 `unarchived`、`all` 或 `archived` 限定标题历史范围。
本地匹配优先，远端结果按到达顺序去重，同一条会话保留两种摘要。
正文超时为 5 秒，任一路超时都提示结果可能不完整。改词、改筛选或退出搜索会取消旧请求。
归档面板拒绝打开时保留查询。

## 构建与升级检查

原生扩展点允许附加行内容，无法同时更改整行点击、当前选中项、隐藏归档筛选和顶部分区。
浏览区从 `@miorin/dsh-watched-sessions` 的 `d14560c` 提取，
原适配基于 `@deepseek-ai/dsh-client-ui-workspace@0.2.2-rc.5` 的 `src/client/rows/WorkspaceBrowser.tsx`。
本次构建锁定 DSH `0.3.0-rc.4`，静态引入该版 `tree.ts`、`Rows.tsx`、`WorkspaceDialogs.tsx` 和相关样式。
菜单、工作区选择器、语言、视图状态和打开命令由宿主提供。
升级时核对上述来源、行操作的属性及触屏样式。
使用方随包保留[共享库](../LICENSE)、[DeepSeek](../LICENSE.deepseek-harness)和 [clsx](../LICENSE.clsx)的许可。

直接使用方在 `devDependencies` 中指定 `"@miorin/dsh-session-list": "link:../../packages/dsh-session-list"`。
两个浏览区构建时内联 TypeScript 和 CSS，保留宿主提供的 React 与原生基础控件。
其他使用方只内联所需逻辑。共享库在内存中检查完整浏览区与各子入口的构建输出。
修改它之后，需要重新构建用到相应入口的插件。
独立源码检出需要相同的相对目录布局。

从工作区根目录执行以下检查。

```sh
pnpm --dir packages/dsh-session-list install --frozen-lockfile
pnpm --dir packages/dsh-header-badge install --frozen-lockfile
pnpm --dir packages/repo-atelier install --frozen-lockfile
npm --prefix packages/dsh-session-list run check
for plugin in dsh-watched-sessions dsh-archived-session-viewer dsh-session-list-toggle \
  dsh-workspace-switcher dsh-session-mention dsh-session-title-history dsh-workspace-title-badge \
  dsh-collapsed-sidebar-status dsh-repo-atelier dsh-model-presets dsh-atlas-profile \
  dsh-session-draft dsh-session-workspace-label; do
  pnpm --dir "plugins/$plugin" install --frozen-lockfile
  npm --prefix "plugins/$plugin" test
  npm --prefix "plugins/$plugin" run check
  node tools/new-dsh-plugin/cli.mts --check "plugins/$plugin"
  (cd "plugins/$plugin" && npm pack --dry-run --json)
done
npm --prefix packages/dsh-session-list run test:clients
```

`test:clients` 要求预先构建常驻、归档、切换、引用、草稿、副标题、
标题历史与标题标签八份客户端，并准备好列表视图的源码依赖。
[交接测试](../test/clients.mts)使用 Cordis、SlotCore 和内存中的 React 组件，检查两种启停次序、引用释放与普通列表筛选。
[扩展测试](../test/extensions.mts)检查实际登记的行组件、旧标题服务和标题标签的轮询切换。
目录、授权和网络请求均由测试提供。
页面中的视觉、焦点、手势、触屏操作与第三方专属样式仍需在实际界面确认。
