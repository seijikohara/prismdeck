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
| `site/`                      | Documentation deck, deployed to GitHub Pages          |
| `e2e/`                       | Playwright smoke tests                                |
| `scripts/`                   | Repository scripts                                    |
| `docs/`                      | Design documents and implementation plans             |

## Commands

Run the commands from the repository root.

| Command                          | Action                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pnpm build`                     | Builds every package with tsdown                                                                             |
| `pnpm test`                      | Runs the tier 1 tests of every package                                                                       |
| `pnpm test:browser`              | Runs the tier 2 tests in Chrome                                                                              |
| `pnpm test:e2e`                  | Runs the tier 3 tests                                                                                        |
| `pnpm typecheck`                 | Type-checks every package and the end-to-end tests with `tsc --noEmit`                                       |
| `pnpm lint`                      | Lints with oxlint, including type-aware rules                                                                |
| `pnpm format`                    | Formats with oxfmt                                                                                           |
| `pnpm format:check`              | Checks the formatting without writing                                                                        |
| `pnpm knip`                      | Reports unused files, exports and dependencies                                                               |
| `pnpm check:publishable`         | Checks that the packed packages contain no `workspace:` or `catalog:` specifiers and no local absolute paths |
| `pnpm check:size`                | Checks the gzip size of each package's `dist/`                                                               |
| `node --test scripts/*.test.mjs` | Runs the tests of the repository scripts                                                                     |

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
- The `commit-msg` hook runs `scripts/check-commit-msg.mjs`, which rejects other headers. Merge and revert commits that git generates pass as they are. The `fixup! `, `squash! ` and `amend! ` headers that `git commit --fixup` and `git commit --squash` write pass when the header after the prefix passes.
- The `pre-commit` hook runs oxlint and oxfmt on the staged files.
- Messages are in English.

## Pull requests

- Keep one concern per pull request.
- Fill in the pull request template: the summary, the tests that ran, and the checklist.
- Add or update tests for every change of behavior.
- Update `README.md`, `CONTRIBUTING.md` and `AGENTS.md` when a change affects what they describe.
- Do not edit `CHANGELOG.md` by hand. The release workflow writes it from the commit messages.
- The `Quality` workflow must pass: build, typecheck, lint, format check, the tier 1 tests on Node.js 24 and 26, the package checks (`check:publishable`, `check:size`, knip), and the tier 2 and tier 3 tests.

## Maintainer setup

Some repository settings live on GitHub, not in a file of the repository. A maintainer sets them once:

- Enable private vulnerability reporting in the repository's security settings (see [Configuring private vulnerability reporting for a repository](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository)). `SECURITY.md`, `CODE_OF_CONDUCT.md` and the "Security vulnerability" link of the issue forms send reports to it; without the setting, GitHub accepts no private report.
- Set up the releases: the `npm` environment, the release GitHub App and its credentials, as [Releases](#releases) describes.
- Set the Pages source to GitHub Actions in the repository's Pages settings, as [The documentation site](#the-documentation-site) describes.

## The documentation site

The `Pages` workflow (`.github/workflows/pages.yml`) deploys the documentation deck of `site/` to GitHub Pages at <https://seijikohara.github.io/prismdeck/>. The deck explains prismdeck and is built with the workspace's own prismdeck. The workflow runs on every push to `main` and on a manual run from the Actions tab.

- The `build` job runs `pnpm build`, which builds the packages and then the deck. `site/deck.config.ts` sets `presenter: true`, so the site holds the presenter page at `/presenter/` and the speaker notes. The job uploads `site/dist` as the Pages artifact.
- The `deploy` job deploys the artifact in the `github-pages` environment.
- Runs share one concurrency group and do not cancel each other, so a deployment in progress finishes before the next starts.
- The build emits relative URLs (`base: './'`), so the deck runs under the `/prismdeck/` sub-path without a base setting.

The workflow deploys only after a maintainer sets the Pages source to **GitHub Actions** once, in the repository's Pages settings.

## Releases

Maintainers publish releases from GitHub Actions with the `Publish` workflow (`.github/workflows/publish.yml`). `prismdeck` and `create-prismdeck` share one version. Each release publishes both packages to npm with provenance through npm Trusted Publishing, so the workflow holds no npm token.

### Running a release

Run the workflow on `main` from the Actions tab, or with the GitHub CLI:

```sh
gh workflow run publish.yml --ref main -f version=0.2.0
gh workflow run publish.yml --ref main -f version=0.2.0 -f dry-run=true
```

The workflow releases the versions after the first release, which is manual (see [The first release](#the-first-release)). Never run the workflow with the version published by hand.

| Input      | Type    | Effect                                                                                                                               |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `version`  | string  | Required. The version of both packages, semver without a leading `v` and without build metadata, for example `0.2.0` or `0.3.0-rc.1` |
| `dry-run`  | boolean | Runs `validate`, `test` and `build` only. Publishes nothing and writes nothing to the repository                                     |
| `skip-git` | boolean | Publishes both packages, but skips `finalize`: no version commit, no tag and no GitHub release                                       |

| Job                        | Steps                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `validate`                 | Checks `version` with `scripts/set-version.mjs`, derives the npm dist-tag, and fails when the tag `v<version>` exists. Unless `dry-run` is set, fails when the run is not on `main`, and, unless `skip-git` is also set, when `DEV_AUTOMATION_CLIENT_ID` or `DEV_AUTOMATION_PRIVATE_KEY` is missing or empty |
| `test`                     | Installs, builds and runs the tier 1 tests                                                                                                                                                                                                                                                                   |
| `build`                    | Sets both packages to `version`, builds, packs both packages with `pnpm pack`, checks that each packed `package.json` reports `version` and contains no `workspace:` or `catalog:` specifier, and uploads the tarballs                                                                                       |
| `publish-prismdeck`        | Publishes the `prismdeck` tarball with `npm publish <tgz> --provenance --access public` in the `npm` environment, with npm 11.5.1 or later. Before the publish, compares the tarball with npm as the integrity rule below describes                                                                          |
| `publish-create-prismdeck` | Publishes the `create-prismdeck` tarball the same way, after `publish-prismdeck`                                                                                                                                                                                                                             |
| `finalize`                 | Sets the versions, adds the version's section to `CHANGELOG.md` with `scripts/changelog.mjs`, commits `chore(release): v<version>`, tags `v<version>`, pushes the commit to `main` and the tag, and creates the GitHub release with the section as notes                                                     |

- `scripts/changelog.mjs` groups the Conventional Commits since the previous release tag by Features (`feat`), Fixes (`fix`), Performance (`perf`) and Other, and leaves out `chore(release)` commits. A Features, Fixes or Performance entry whose header has `!` starts with **Breaking:**; an Other entry keeps its whole header.
- The previous release tag is the latest `v*` tag reachable from the commit that the run releases, prereleases included. A stable release after a prerelease, such as `1.0.0` after `1.0.0-beta.2`, lists only the commits since that prerelease.
- A `skip-git` release leaves no tag and no version commit: `main` keeps the previous version in its `package.json` files, and the commits of that release appear in the changelog section of the next release that runs `finalize`.
- `finalize` adds the release commit on top of the commit that the run started from. When `main` moves during the run, the push fails after both packages are published; add the version commit, the tag and the GitHub release by hand then. When `finalize` fails for another reason, fix the cause and re-run the failed job.
- Integrity rule: before each publish, `scripts/check-registry.mjs` compares the sha512 integrity of the tarball with `npm view <package>@<version> dist.integrity`. The job publishes when npm answers E404, skips the publish when npm holds the version with the same integrity, and fails before any write when npm holds the version with another integrity or `npm view` fails otherwise. The job also fails before any write when the script prints anything but `publish` or `skip`, an empty output included, so that `finalize` never tags a version that npm may not hold.
- When a publish job fails, fix the cause and use "Re-run failed jobs" on the run. The rerun reuses the packed tarballs and the outputs of the jobs that passed, so the integrity rule skips the package that npm already holds. "Re-run failed jobs" works only while the `packages` artifact exists, which is 7 days after the run. After that, start a new run with the same version only when `main` has not moved since the failed run; a new run builds from the current `main`, and the integrity rule fails a run whose tarball differs from the one npm holds. A rebuild is not guaranteed to be byte-identical, because `.nvmrc` pins only the Node.js major version; when the integrity rule fails such a run, release a new version.

### Prereleases

A version with a prerelease part, such as `1.0.0-beta.1`, is published under an npm dist-tag instead of `latest`, and its GitHub release is marked as a prerelease. The dist-tag is the first prerelease identifier: `beta` for `1.0.0-beta.1`. It is `next` when that identifier is numeric (`1.0.0-1`) or `latest`. `validate` rejects a first identifier that npm reads as a semver range and so refuses as a dist-tag: `x` or `X` after any number of `v` (`1.0.0-x.1`), and a number after one or more `v` (`1.0.0-v2.0`). Users install a prerelease with `npm install prismdeck@beta`.

### The release GitHub App

`finalize` pushes to `main`, which keeps its branch protection. The job's `GITHUB_TOKEN` keeps `contents: read`; every write uses an installation token of a GitHub App, which `actions/create-github-app-token` creates for the job. The App needs:

- an installation on this repository with the `contents: write` permission;
- a place on the bypass list of every rule of `main` that would block its direct push: the rule that requires pull requests, and the rules that require status checks or signed commits when `main` has them. The release commit is a direct push of an unsigned commit that no check has run on.

The repository holds the App's credentials:

| Name                         | Kind                | Content                               |
| ---------------------------- | ------------------- | ------------------------------------- |
| `DEV_AUTOMATION_CLIENT_ID`   | Repository variable | The GitHub App's client ID            |
| `DEV_AUTOMATION_PRIVATE_KEY` | Repository secret   | A private key of the GitHub App (PEM) |

The release commit and tag carry the App's bot account as the author.

### The first release

npm Trusted Publishing needs the packages to exist on npm, so the first release is manual:

1. On an up-to-date `main`, set the version and build:

   ```sh
   node scripts/set-version.mjs 0.1.0
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. Pack both packages into a temporary directory, and from an npm account with two-factor authentication, publish `prismdeck`, then `create-prismdeck`:

   ```sh
   out="$(mktemp -d)"
   (cd packages/prismdeck && pnpm pack --pack-destination "$out")
   (cd packages/create-prismdeck && pnpm pack --pack-destination "$out")
   npm publish "$out/prismdeck-0.1.0.tgz" --access public
   npm publish "$out/create-prismdeck-0.1.0.tgz" --access public
   ```

3. Register the workflow as the trusted publisher of each package (npm 11.15.0 or later; see the [`npm trust` documentation](https://docs.npmjs.com/cli/v11/commands/npm-trust)). npm 12 requires `--allow-publish` or `--allow-stage-publish` when it creates a trust; `--allow-publish` lets the workflow run `npm publish`:

   ```sh
   npm trust github prismdeck --repo seijikohara/prismdeck --file publish.yml --env npm --allow-publish
   npm trust github create-prismdeck --repo seijikohara/prismdeck --file publish.yml --env npm --allow-publish
   ```

4. Create the `npm` environment in the repository settings. Under "Deployment branches and tags", allow only the `main` branch, and optionally add required reviewers. npm Trusted Publishing checks the workflow file name and the environment, not the branch, and a branch can edit its own `publish.yml`, so this environment setting, not the `main` check of `validate`, is the control that keeps releases on `main`.
5. Discard the version change with `git restore packages`. The first release that the workflow makes lists every commit since the start of the repository in its changelog section, because no release tag exists before it.

Later releases run the workflow with a later version, such as `0.2.0`. npm Trusted Publishing needs npm 11.5.1 or later and Node.js 22.14.0 or later (see [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers)).
