# Contributing to prismdeck

Contributions follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues as [SECURITY.md](SECURITY.md) describes, not in public issues.

## Setup

1. Install Node.js 26 (`.nvmrc`). The packages support Node.js 24 and later.
2. Install pnpm 12. The `packageManager` field of `package.json` pins the exact version.
3. Install the dependencies:

   ```sh
   pnpm install
   ```

   The `prepare` script installs the Git hooks of `lefthook.yml`.

## Repository layout

| Path                         | Content                                               |
| ---------------------------- | ----------------------------------------------------- |
| `packages/prismdeck/`        | Runtime, Vite plugin and CLI                          |
| `packages/create-prismdeck/` | Project generator; ships `template/` and copies it    |
| `examples/basic/`            | Sample deck; the target of the end-to-end smoke tests |
| `e2e/`                       | Playwright smoke tests                                |
| `scripts/`                   | Repository scripts                                    |
| `docs/`                      | Design documents and implementation plans             |

## Commands

Run the commands from the repository root.

| Command                          | Action                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm build`                     | Builds every package with tsdown                                                 |
| `pnpm test`                      | Runs the tier 1 tests of every package                                           |
| `pnpm test:browser`              | Runs the tier 2 tests in Chrome                                                  |
| `pnpm test:e2e`                  | Runs the tier 3 tests                                                            |
| `pnpm typecheck`                 | Type-checks every package and the end-to-end tests with `tsc --noEmit`           |
| `pnpm lint`                      | Lints with oxlint, including type-aware rules                                    |
| `pnpm format`                    | Formats with oxfmt                                                               |
| `pnpm format:check`              | Checks the formatting without writing                                            |
| `pnpm knip`                      | Reports unused files, exports and dependencies                                   |
| `pnpm check:publishable`         | Checks that the packed packages contain no `workspace:` or `catalog:` specifiers |
| `pnpm check:size`                | Checks the gzip size of each package's `dist/`                                   |
| `node --test scripts/*.test.mjs` | Runs the tests of the repository scripts                                         |

Type checking and type-aware lint read the built declarations of workspace dependencies, so run `pnpm build` before `pnpm typecheck` and `pnpm lint`. The build also runs publint on both packages and arethetypeswrong on `prismdeck`; an error of either fails it.

### End-to-end tests

The tier 2 and tier 3 tests run in the installed Google Chrome. Install it once with Playwright when it is missing:

```sh
pnpm exec playwright install chrome
```

`pnpm test:e2e` starts two servers: `prismdeck preview` of `examples/basic` on port 4173, and `examples/basic/dist/` as `pnpm build` writes it on port 4174. Run `pnpm build` first. Outside CI, a server that already listens on either port is reused. A failed run writes its report to `playwright-report/`; open it with `pnpm exec playwright show-report`.

## Test tiers

| Tier | Tool                                                                       | Scope                                                                                                                                                                                                                  | Size              |
| ---- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1    | Vitest with `environment: node`; happy-dom per file that needs the DOM     | Pure logic: Markdown parsing, configuration validation, settings resolution, CLI arguments, scaffolding, space math, arrangements, flights, move parameters, the picker, navigation, and GPU code against fake devices | All logic         |
| 2    | Vitest browser mode with `@vitest/browser-playwright`, `channel: 'chrome'` | Chrome contracts of HTML in Canvas and WebGPU: the API members exist, the adapter is available, `drawable` and `paint` behave as noted, the hit-test workaround holds                                                  | 10 to 20 tests    |
| 3    | `@playwright/test`, `channel: 'chrome'`                                    | `examples/basic` served by `prismdeck preview`: startup, a move, the text-at-rest comparison; a generated project builds                                                                                               | 10 tests or fewer |

- Logic is split into pure functions, so tier 1 covers it.
- Tier 3 holds 10 tests or fewer. A new tier 3 test states why tier 1 cannot hold it, because browser tests are slow and flaky compared with unit tests.
- Standard CI runners lack WebGPU. GPU-dependent tests call `navigator.gpu?.requestAdapter()` first and skip when it resolves `null`.

## Commit convention

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>(<scope>)!: <subject>
```

- `<type>` is one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` and `revert`.
- `(<scope>)` is optional. `!` marks a breaking change and is optional.
- The `commit-msg` hook runs `scripts/check-commit-msg.mjs`, which rejects other headers. Merge and revert commits that git generates pass as they are.
- The `pre-commit` hook runs oxlint and oxfmt on the staged files.
- Messages are in English.

## Pull requests

- Keep one concern per pull request.
- Fill in the pull request template: the summary, the tests that ran, and the checklist.
- Add or update tests for every change of behavior.
- Update `README.md`, `CONTRIBUTING.md` and `AGENTS.md` when a change affects what they describe.
- Do not edit `CHANGELOG.md` by hand. The release workflow writes it from the commit messages.
- The `Quality` workflow must pass: build, typecheck, lint, format check, the tier 1 tests on Node.js 24 and 26, the package checks (`check:publishable`, `check:size`, knip), and the tier 2 and tier 3 tests.

## Releases

Maintainers publish releases from GitHub Actions.
