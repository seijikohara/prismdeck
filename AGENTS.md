# AGENTS.md

Guide for coding agents that contribute to prismdeck. `CONTRIBUTING.md` holds the same rules for people.

## Layout

```text
packages/prismdeck/         runtime + Vite plugin + CLI (exports ".", "./vite", "./runtime"; bin "prismdeck")
packages/create-prismdeck/  scaffolder; ships template/ and copies it
examples/basic/             sample deck; the target of the E2E smoke tests
site/                       documentation deck, deployed to GitHub Pages with the presenter page
e2e/                        Playwright smoke tests (10 or fewer)
scripts/                    repository scripts (commit message check, publishability check, size check, changelog)
docs/                       design/, plans/, notes/
```

- The workspace uses pnpm with `catalog:` versions in `pnpm-workspace.yaml`. Add a dependency to the catalog and refer to it as `catalog:`.
- Every package is ESM only, with `"type": "module"`, and supports Node.js 24 and later.
- The compiler options live in `tsconfig.base.json`. They include `isolatedDeclarations`, so every export has an explicit type.

## Commands

Run the commands from the repository root.

| Command                             | Action                                                                |
| ----------------------------------- | --------------------------------------------------------------------- |
| `pnpm install`                      | Installs the dependencies and the Git hooks                           |
| `pnpm build`                        | Builds every package with tsdown                                      |
| `pnpm test`                         | Runs the tier 1 tests                                                 |
| `pnpm test:browser`                 | Runs the tier 2 tests in Chrome                                       |
| `pnpm test:e2e`                     | Runs the tier 3 tests                                                 |
| `pnpm typecheck`                    | Type-checks every package and `e2e/`; run `pnpm build` first          |
| `pnpm lint`                         | Lints with oxlint, including type-aware rules; run `pnpm build` first |
| `pnpm format` / `pnpm format:check` | Formats with oxfmt, or checks the formatting                          |
| `pnpm knip`                         | Reports unused files, exports and dependencies                        |
| `pnpm --filter <package> test`      | Runs the tier 1 tests of one package                                  |
| `node --test scripts/*.test.mjs`    | Runs the tests of the repository scripts                              |

After a change, run the tests of the changed package, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.

## Test tiers

| Tier | Tool                                                                       | Scope                                                                               | Size              |
| ---- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------- |
| 1    | Vitest with `environment: node`; happy-dom per file that needs the DOM     | Pure logic, and GPU code against fake devices                                       | All logic         |
| 2    | Vitest browser mode with `@vitest/browser-playwright`, `channel: 'chrome'` | Chrome contracts of HTML in Canvas and WebGPU                                       | 10 to 20 tests    |
| 3    | `@playwright/test`, `channel: 'chrome'`                                    | `examples/basic` served by `prismdeck preview`, and a generated project that builds | 10 tests or fewer |

- Split logic into pure functions so tier 1 covers it.
- Tier 3 holds 10 tests or fewer. A new tier 3 test states why tier 1 cannot hold it.
- GPU-dependent tests call `navigator.gpu?.requestAdapter()` first and skip when it resolves `null`, because standard CI runners lack WebGPU.

## Comments

- Write every text in the repository in English, without jokes.
- A comment states behavior and measurements on its own terms.
- A comment refers to no material outside the repository, except public URLs.
- Files, comments, tests, fixtures and commit messages contain no local absolute paths, personal user names, personal email addresses, company information or internal host names.

## Commit format

Commit messages follow Conventional Commits, and the `commit-msg` hook checks them:

```text
<type>(<scope>)!: <subject>
```

- `<type>` is one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` and `revert`.
- `(<scope>)` and `!` are optional. `!` marks a breaking change.
- Do not bypass the Git hooks.
- Do not edit `CHANGELOG.md` by hand. The release workflow writes it.
