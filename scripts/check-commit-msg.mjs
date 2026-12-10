// Checks that the first line of a commit message follows Conventional Commits.
// Lefthook runs this file in the commit-msg hook with the message file as the first argument.
import { readFileSync, realpathSync } from 'node:fs';
import { argv, exit, stderr } from 'node:process';
import { fileURLToPath } from 'node:url';

const TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];

const HEADER_PATTERN = new RegExp(`^(?:${TYPES.join('|')})(?:\\([^()\\s]+\\))?!?: \\S`);

const GIT_GENERATED_PREFIXES = ['Merge ', 'Revert "'];

/**
 * The prefixes that `git commit --fixup`, `--squash` and `--fixup=amend:` write before the header
 * of the commit that they target.
 */
const AUTOSQUASH_PREFIXES = ['fixup! ', 'squash! ', 'amend! '];

const EXPECTED_FORMAT = `Expected the first line as "<type>(<scope>)!: <subject>", where <type> is one of ${TYPES.join(', ')}, and "(<scope>)" and "!" are optional.`;

/**
 * Returns whether a commit message header follows Conventional Commits.
 * Headers that git generates for merges and reverts are accepted as they are. A header that
 * starts with a prefix of {@link AUTOSQUASH_PREFIXES} is accepted when the header after the
 * prefix is accepted.
 * @param {string} header The first line of the commit message.
 * @returns {boolean}
 */
export function isConventional(header) {
  if (GIT_GENERATED_PREFIXES.some((prefix) => header.startsWith(prefix))) {
    return true;
  }
  const autosquash = AUTOSQUASH_PREFIXES.find((prefix) => header.startsWith(prefix));
  if (autosquash !== undefined) {
    return isConventional(header.slice(autosquash.length));
  }
  return HEADER_PATTERN.test(header);
}

/**
 * Returns the first line of a commit message that is neither empty nor a git comment.
 * @param {string} message The whole commit message file.
 * @returns {string}
 */
function firstLine(message) {
  const line = message.split(/\r?\n/).find((text) => text.trim() !== '' && !text.startsWith('#'));
  return line ?? '';
}

/**
 * Returns whether Node.js runs this file as the main script. Both paths are resolved to real
 * paths, because a hook can run the script through a symbolic link.
 * @returns {boolean}
 */
function isMainScript() {
  const script = argv[1];
  return (
    script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url))
  );
}

if (isMainScript()) {
  const messageFile = argv[2];
  if (messageFile === undefined) {
    stderr.write('Usage: node scripts/check-commit-msg.mjs <commit message file>\n');
    exit(1);
  }
  const header = firstLine(readFileSync(messageFile, 'utf8'));
  if (!isConventional(header)) {
    stderr.write(`Invalid commit message header: "${header}"\n${EXPECTED_FORMAT}\n`);
    exit(1);
  }
}
