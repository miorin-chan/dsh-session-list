# Changelog

All notable changes to `@miorin/dsh-session-list` will be documented in this file.

## 0.2.2 — 2026-12-22

- Emit compiled ESM `.js` and `.d.ts` files under `dist/` for all lightweight helper subpaths
  so npm consumers can import them directly in Node without type-stripping errors.
- Move helper type dependencies (`@deepseek-ai/cordis`, `@deepseek-ai/dsh-api-session-controller`,
  `@deepseek-ai/dsh-client-ui-sidebar`, `@deepseek-ai/dsh-session`) into `dependencies`
  so consumers resolve subpath declarations cleanly from npm.

## 0.2.1 — 2026-12-22

- Unify third-party license attributions into `THIRD-PARTY-NOTICES.md` and update package documentation.

## 0.2.0 — 2026-12-21

- Removed the obsolete `LIST_PREFERENCE_KEYS.countSearch` cross-plugin preference key.

## 0.1.0 — 2026-12-21

- Initial shared DSH session browser, workspace/tree/flat sidebar views, search, archive navigation,
  and standalone lightweight subpath helpers (`archive`, `attention`, `catalog`, `drafts`, `preferences`,
  `scope`, `search`).
