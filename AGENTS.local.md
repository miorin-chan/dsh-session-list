# Shared session list

Read [DESIGN.md](DESIGN.md) and [README.md](README.md) before changing the library.
This is a build-time TypeScript dependency of the standalone watched and archive plugins.
Keep feature state with each plugin and avoid package-level runtime side effects.
Maintain native component attribution and the DeepSeek and clsx notices in consumer packages.
Run `pnpm install --frozen-lockfile`, `npm run check` and `npm pack --dry-run` here.
Rebuild and check both consumers after changing the library, then run `npm run test:clients` here.

## Project documentation

- [DESIGN.md](DESIGN.md) is the canonical product design in Chinese.
- [README.md](README.md) and [README.zh.md](README.zh.md) cover setup in English and Chinese.
- [Integration notes](docs/README.md) document the host contract, version dependencies and verification in Chinese.
- Format Markdown with `python3 docs/scripts/reflow md <path>` and use `prek install` in a fresh checkout.
