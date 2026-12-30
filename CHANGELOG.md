# Changelog

All notable changes to `@miorin/dsh-session-list` will be documented in this file.

## 0.2.6 — 2026-12-30

- Align the sidebar browser, search helpers and shared session types with the new DSH release line.

## 0.2.5 — 2026-12-28

- Use the session search stream for sidebar results and update the browser test fixtures to match.

## 0.2.4 — 2026-12-26

- Re-render a session row only when it looks different, instead of on every list update.
  In a flat list of 400 sessions, main-thread time drops by 36% while switching sessions
  and by 24% while a reply streams.
- Use one session drag for the grouped and flat lists, which reads the latest marker,
  order and watched section when the drag ends.

## 0.2.3 — 2026-12-26

- Remove the deprecated `renameWorkspace` helper to align with the DSH 0.4.0 workspace controller contract.
- Align the archive viewer client test fixture with the `mainView` contract.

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
