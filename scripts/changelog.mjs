// Adds the section of a release to CHANGELOG.md from the Conventional Commits since the
// previous release tag, and prints the section, which the release workflow uses as the notes.
// Usage: node scripts/changelog.mjs <version>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { isSemver } from './set-version.mjs';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
const CHANGELOG_PATH = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));

/** The glob of the tags that mark releases. */
const RELEASE_TAG_GLOB = 'v[0-9]*';

/** The commits that the release workflow makes, which no section lists. */
const RELEASE_COMMIT_PATTERN = /^chore\(release\)/;

/** `<type>(<scope>)!: <subject>`, with the scope and `!` optional. */
const HEADER_PATTERN = /^([a-z]+)(?:\(([^()\s]+)\))?(!)?: (.+)$/;

/** The groups of a section in their order; a commit whose type no group names goes to Other. */
const GROUPS = [
  { title: 'Features', type: 'feat' },
  { title: 'Fixes', type: 'fix' },
  { title: 'Performance', type: 'perf' },
];
const OTHER_TITLE = 'Other';

const UNRELEASED_PATTERN = /^## \[Unreleased\][^\S\n]*$/m;

const NO_CHANGES = 'No changes.';
const BREAKING_PREFIX = '**Breaking:** ';

/**
 * Returns the group title and the list entry of a commit header.
 * A grouped entry drops the type and keeps the scope; an entry of Other keeps the whole header.
 * @param {string} header
 * @returns {{ title: string, text: string }}
 */
function classify(header) {
  const match = HEADER_PATTERN.exec(header);
  const group = match && GROUPS.find((candidate) => candidate.type === match[1]);
  if (!match || !group) {
    return { title: OTHER_TITLE, text: header };
  }
  const [, , scope, breaking, subject] = match;
  const text = `${breaking ? BREAKING_PREFIX : ''}${scope ? `${scope}: ` : ''}${subject}`;
  return { title: group.title, text };
}

/**
 * Renders the CHANGELOG.md section of a release. The entries keep the order of `commits` and
 * name each commit by its abbreviated hash, without links.
 * @param {string} version The released version.
 * @param {string} date The release date as `YYYY-MM-DD`.
 * @param {readonly { readonly header: string, readonly hash: string }[]} commits
 * @returns {string}
 */
export function renderSection(version, date, commits) {
  /** @type {Map<string, string[]>} */
  const entries = new Map([...GROUPS.map(({ title }) => title), OTHER_TITLE].map((t) => [t, []]));
  for (const { header, hash } of commits) {
    if (RELEASE_COMMIT_PATTERN.test(header)) {
      continue;
    }
    const { title, text } = classify(header);
    entries.get(title)?.push(`- ${text} (${hash})`);
  }
  const blocks = [...entries]
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => `### ${title}\n\n${lines.join('\n')}\n`);
  const body = blocks.length > 0 ? blocks.join('\n') : `${NO_CHANGES}\n`;
  return `## [${version}] - ${date}\n\n${body}`;
}

/**
 * Inserts a section right below the `## [Unreleased]` heading, above the previous releases.
 * @param {string} changelog The text of CHANGELOG.md.
 * @param {string} section A section from {@link renderSection}.
 * @returns {string}
 */
export function insertSection(changelog, section) {
  const match = UNRELEASED_PATTERN.exec(changelog);
  if (!match) {
    throw new Error('CHANGELOG.md has no "## [Unreleased]" heading');
  }
  const end = match.index + match[0].length;
  const rest = changelog.slice(end).replace(/^\s+/, '');
  const tail = rest === '' ? '' : `\n${rest.endsWith('\n') ? rest : `${rest}\n`}`;
  return `${changelog.slice(0, end)}\n\n${section}${tail}`;
}

/**
 * Parses the output of `git log --format=%h%x09%s`.
 * @param {string} output
 * @returns {{ hash: string, header: string }[]}
 */
export function parseLog(output) {
  return output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const tab = line.indexOf('\t');
      return { hash: line.slice(0, tab), header: line.slice(tab + 1) };
    });
}

/**
 * Runs git in the repository root and returns its output.
 * @param {string[]} args
 * @returns {string}
 */
function git(args) {
  return execFileSync('git', args, { cwd: ROOT_DIR, encoding: 'utf8' });
}

/**
 * Returns the commits since the latest release tag reachable from HEAD, oldest first, or every
 * commit when no release tag exists. Merge commits are left out.
 * @returns {{ hash: string, header: string }[]}
 */
function commitsSinceLastRelease() {
  const tags = git(['tag', '--list', RELEASE_TAG_GLOB, '--merged', 'HEAD']).trim();
  const range =
    tags === ''
      ? 'HEAD'
      : `${git(['describe', '--tags', '--abbrev=0', '--match', RELEASE_TAG_GLOB, 'HEAD']).trim()}..HEAD`;
  return parseLog(git(['log', '--no-merges', '--reverse', '--format=%h%x09%s', range]));
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const version = argv[2];
  if (version === undefined || !isSemver(version)) {
    stderr.write('Usage: node scripts/changelog.mjs <version>, where <version> is semver\n');
    exit(1);
  }
  const date = new Date().toISOString().slice(0, 10);
  const section = renderSection(version, date, commitsSinceLastRelease());
  writeFileSync(CHANGELOG_PATH, insertSection(readFileSync(CHANGELOG_PATH, 'utf8'), section));
  stdout.write(section);
}
