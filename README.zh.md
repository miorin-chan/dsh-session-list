# 共享会话列表

[English](README.md)

「常驻会话」与「查看归档会话」在构建时各自打入这份浏览区和样式。
用户可单独或同时启用这两个插件，无需额外安装共享库。

只需要会话数据的插件可以按需引入目录、活动、归档、草稿、设备偏好、列表快照和搜索七个子入口。
这些入口不引入 React 或样式。给会话行加内容的插件可以直接使用 DSH 原生插槽。

源码按 DSH `0.3.0-rc.4` 适配。使用 Node.js 22.18 以上版本和 pnpm。
从工作区构建时，先在此目录执行 `pnpm install --frozen-lockfile`，再构建使用方。
运行 `npm run check` 检查共享库，按[接入说明](docs/README.md#构建与升级检查)重建相关插件后执行 `npm run test:clients`。

参见[产品设计](DESIGN.md)及[插件接入清单与示例](docs/ecosystem.md)。
