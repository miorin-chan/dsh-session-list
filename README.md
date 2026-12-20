# Shared DSH session list

[简体中文](README.zh.md)

`@miorin/dsh-session-list` supplies the sidebar used by **Watched sessions** and **View archived chats**.
Each plugin bundles the browser and its styles.
Users can enable either plugin or both.

Plugins that need only session data can import `catalog`, `attention`, `archive`,
`drafts`, `preferences`, `scope` or `search` as subpaths.
These helpers bundle without React, CSS or a runtime dependency on this package.
Row extensions can register directly with DSH and keep their existing lifecycle.

This workspace package targets DSH `0.3.0-rc.4`. Use Node.js 22.18 or newer and pnpm.
Run `pnpm install --frozen-lockfile` here before building consumers, then run `npm run check`.
Follow the [integration notes](docs/README.md) to rebuild affected clients and run `npm run test:clients`.

See the [product design](DESIGN.md) and [plugin guide](docs/ecosystem.md) for handoff rules and entry points.
