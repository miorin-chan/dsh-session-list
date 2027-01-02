# 共享会话列表接入说明

[产品设计](../DESIGN.md)说明启停组合与用户可见的行为。
[中文说明](../README.zh.md)和[英文说明](../README.md)介绍构建环境。
要接入插件，先查[使用方清单](ecosystem.md)，按需求选择浏览区、纯逻辑入口或原生行扩展。

## 如何接管和归还列表

常驻、归档和 ACP 分别打包，独立安装的插件可以使用不同的模块实例。
三者通过宿主插槽和归档服务协调。
[挂载入口](../src/mount.tsx)从 `slots.entries('sidebar.workspaces')` 取出优先级为 0 的原生登记，
核对 `workspace` 语言空间、目录选择入口、`dsh.workspace.view.v5` 视图状态、操作和选择器。
复用原生状态与命令后，分组、手动排序和归档筛选在切换时继续生效。

`mountSessionList(ctx, options)` 返回清理函数。
每个调用方都传入内联样式和按当前语言读取的 `searchTimedOut()`。
[选项类型](../src/contract.ts)还按提供方区分三组参数。

| 提供方 | 输入 | 自己负责的状态 |
| --- | --- | --- |
| `watched`，优先级 −2 | `section` 和 `mountMenu` | 常驻编号和顺序、视图、草稿判据、拖拽、焦点与计时。 |
| `archive`，优先级 −1 | `viewer` | 只读主面板、权限检查、会话引用以及加载和重试。 |
| `acp`，优先级 −0.5 | `catalog` | 对话摘要、当前选择、原件、接管确认、打开与菜单操作。 |

原生登记持续存在。各插件按优先级和私有子插槽声明互相识别，只有宿主选中的登记渲染组件。
原生登记更换时重新绑定。其他插件已优先占用浏览区或宿主接口不兼容时，撤回共享列表和附属菜单。
部分挂载失败会释放已经登记的资源，等新的宿主登记到来再试，避免自己的撤销通知触发无限重试。
旧版常驻和归档遇到未识别的负优先级会自行撤回列表。
请同步更新这两个插件以保留常驻分区和配套扩展。

## 数据边界

1. [顶部分区](../src/section.ts)在同一提供方内使用固定的 `useSection`。
   常驻分区传回内容、普通列表排除集、拖拽事件和搜索结果归属。
   归档和 ACP 单用空分区。
2. [归档服务](../src/archive.ts)由面板提供。
   归档列表直接持有该对象，其他列表通过 Cordis 跟踪 `miorinArchivedSessionViewer`，在点击时重新查找。
   `open(id)` 同步返回是否接手，`viewing` 发布正在查看的编号或 `null`，`viewLabel()` 提供只读查看提示。
   归档行核对 `session/events` 和 `session/follow` 后，在原生悬浮卡片和读屏描述中使用同一提示。
   最终访问权限由面板再次检查。
3. [浏览区](../src/WorkspaceBrowser.tsx)用完整目录生成排序和搜索输入。
   只在隐藏归档时为列表派生一个临时副本，保留目标的归档标记，排除其他归档。
   原生行继续决定灰色外观、拖拽限制和操作区。目标可见时用原生 `onReveal` 滚动一次。
   自动展开和临时增加的可见行数不写入偏好，用户主动折叠仍生效。
   列表每次更新都会重新派生全部行数据，而大多数行看起来并没有变化。
   原生会话行因此按显示内容比较，标题、状态和时间文字都相同就跳过渲染。
   行内的插槽、菜单和权限检查各自订阅，不受影响。
   跳过渲染的行沿用旧的拖拽回调，所以回调在触发时才读取最新的标记、顺序和常驻分区。
4. [普通列表快照](../src/ordinary-list-scope.ts)由正在显示的浏览区发布。
   其他插件从 `slots.entriesOfSlot('sidebar.workspaces')[0]` 获取当前登记，通过 `inject()` 读取 `ordinaryListScope`。
   [订阅函数](../src/scope.ts)只跟随当前生效项，交接时释放旧订阅。
   快照包含 `excludedIds`、`archiveFilter`、`viewingArchiveId` 和 `groupBy`。
   可选 `localRows` 每项仅含本地行键、组键、活动和选中标志，`viewingOriginalId` 指向回看原件时可见的真实目标。
   分组变化也会更新快照。折叠成窄栏或卸载时清空快照。

## 混合目录

ACP 提供方通过自己的 `inject().catalog` 暴露 `ConversationCatalog`。
其他提供方监听整个 `sidebar.workspaces` 登记集合，即使 ACP 的浏览区未胜出，也能订阅该目录。
停用 ACP 会释放订阅，换掉正在显示的浏览区则重新读取同一份目录。
目录只发布摘要和当前面板的选择，`open` 和 `Menu` 继续由 ACP 插件持有。

[行合并](../src/conversations.ts)在宿主完成原生成员筛选和排序后执行。
`acp:` 开头的键只用于渲染，遇到真实编号冲突时继续加前缀。
普通视图在计算分页前合并，搜索按相同的本地匹配规则重新排列候选项，再接回原生正文与旧标题的独有命中。
[本地行](../src/ConversationRow.tsx)沿用原生样式和键盘手势，不调用原生权限 Hook、行插槽、拖动和会话命令。
原生拖动的保存参数和常驻区的输入仍来自原生目录。
搜索本身只向宿主提交查询词和原筛选。

只有 ACP 确认接管完成后才传递 `targetId`。
先用未过滤的原生目录消除重复，再按真实目标的权限和视图规则展示。
若原生行先到，确认前两个独立身份都可能短时出现。
双方都到达后重置行切换动画，避免淡出的原件副本与目标重叠。
对已归档或不适合单列的目标，不允许把原件重新插入普通列表来绕过筛选。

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
原适配基于 `@deepseek-ai/dsh-client-ui-workspace` 的 `src/client/rows/WorkspaceBrowser.tsx`。
构建时静态引入当前版本 DSH 的上游源码（`tree.ts`、`Rows.tsx`、`WorkspaceDialogs.tsx` 和相关样式）。
菜单、工作区选择器、语言、视图状态和打开命令由宿主提供。
升级时核对上述来源、行操作的属性及触屏样式。
会话行的比较规则写在 `sameSessionRow` 中，它只比较更新时间换算出的时长。
新版原生行若把 `updatedAt` 或 `now` 用在别处，或宿主在切换语言时不再传入新的 `t`，都要同步修改这条规则。
第三方版权与许可声明统一维护在 [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md)。

已发布的消费插件在 `devDependencies` 中固定 `@miorin/dsh-session-list` 已发布的 SemVer 版本；跨仓本地修改期间，
可临时改为 `"link:../../packages/dsh-session-list"`（如运行 `tools/dsh-plugin-ts/repin.mts --link-packages`）
以便联调验证，发布时再恢复为 npm 版本。
三个浏览区构建时内联 TypeScript 和 CSS，保留宿主提供的 React 与原生基础控件。
其他使用方只内联所需逻辑。共享库在内存中检查完整浏览区与各子入口的构建输出。
修改它之后，需要重新构建用到相应入口的插件。
独立源码检出需要相同的相对目录布局。

从工作区根目录执行以下检查。

```sh
pnpm --dir packages/dsh-session-list install --frozen-lockfile
pnpm --dir packages/dsh-header-badge install --frozen-lockfile
pnpm --dir packages/repo-atelier install --frozen-lockfile
npm --prefix packages/dsh-session-list run check
for plugin in dsh-watched-sessions dsh-archived-session-viewer dsh-acp-agents dsh-session-list-toggle \
  dsh-workspace-switcher dsh-session-mention dsh-session-title-history dsh-workspace-title-badge \
  dsh-collapsed-sidebar-status dsh-repo-atelier dsh-model-presets dsh-atlas-profile \
  dsh-session-draft dsh-session-workspace-label; do
  pnpm --dir "plugins/$plugin" install --frozen-lockfile
  npm --prefix "plugins/$plugin" test
  npm --prefix "plugins/$plugin" run check
  node tools/new-dsh-plugin/cli.mts --check "plugins/$plugin"
  (cd "plugins/$plugin" && pnpm pack --dry-run --json)
done
npm --prefix packages/dsh-session-list run test:clients
```

`test:clients` 要求预先构建常驻、归档、切换、引用、草稿、副标题、
标题历史与标题标签八份客户端，并准备好列表视图的源码依赖。
[交接测试](../test/clients.mts)使用 Cordis、SlotCore 和内存中的 React 组件，
检查编译后的常驻与归档插件、动态加入的 ACP 目录、引用释放与普通列表筛选。
[提供方测试](../test/providers.test.mts)覆盖三方六种顺序，[浏览区测试](../test/browser.test.mts)覆盖菜单、
定位、接管交接，以及会话行的渲染时机和拖拽。
[扩展测试](../test/extensions.mts)检查实际登记的行组件、旧标题服务和标题标签的轮询切换。
目录、授权和网络请求均由测试提供。
页面中的视觉、焦点、手势、触屏操作与第三方专属样式仍需在实际界面确认。
