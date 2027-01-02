# Shared session list

Read [DESIGN.md](DESIGN.md) and [README.md](README.md) before changing the library.
This build-time TypeScript package supplies the watched and archive browsers and separate UI-free helpers.
Keep feature state with each plugin and avoid package-level runtime side effects.
Include the library license in direct consumers.
Preserve native component attribution and the DeepSeek and clsx notices in plugins that bundle the browser.
Run `pnpm install --frozen-lockfile`, `pnpm run check` and `pnpm pack --dry-run` here.
Rebuild and check affected consumers after changing the library, then run `pnpm run test:clients` here.

## Project documentation

- [DESIGN.md](DESIGN.md) is the canonical product design in Chinese.
- [README.md](README.md) and [README.zh.md](README.zh.md) cover setup in English and Chinese.
- [Integration notes](docs/README.md) document the host contract, version dependencies and verification in Chinese.
- [Plugin guide](docs/ecosystem.md) maps shared entry points to their consumers and native collaborators.
- Format Markdown with `python3 docs/scripts/reflow md <path>` and use `prek install` in a fresh checkout.
