// Decides whether the publish workflow publishes a tarball, from what npm holds for its version.
// Usage:
//   node scripts/check-registry.mjs <package> <version> <tgz>
// Prints `publish` when npm does not hold the version (E404), and `skip` when npm holds it with
// the integrity of the tarball. Exits 1 when npm holds it with another integrity, and on any other
// npm error, so that nothing is published on an unknown state.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

/** The action for a version that npm does not hold. */
export const PUBLISH = 'publish';

/** The action for a version that npm holds with the integrity of the tarball. */
export const SKIP = 'skip';

/** The hash of the `dist.integrity` that npm reports for a published tarball. */
const INTEGRITY_ALGORITHM = 'sha512';

/** A Subresource Integrity string of {@link INTEGRITY_ALGORITHM}, as `npm view` prints it. */
const INTEGRITY_PATTERN = /^sha512-[A-Za-z0-9+/]+={0,2}$/;

/** The npm error code of a package or version that the registry does not hold. */
const NOT_FOUND_CODE = 'E404';

/** The `npm view` field that holds the integrity of the published tarball. */
const INTEGRITY_FIELD = 'dist.integrity';

/**
 * @typedef {object} NpmViewResult
 * @property {number | null} status The exit code of `npm view`, or `null` when it did not exit.
 * @property {string | null | undefined} stdout `null` or `undefined` when npm did not start.
 * @property {string | null | undefined} stderr `null` or `undefined` when npm did not start.
 * @property {Error} [error] The error of `spawnSync` when npm did not start, such as ENOENT
 *   when no `npm` command is on the PATH.
 */

/**
 * Returns the sha512 integrity of tarball bytes in the `sha512-<base64>` form of `dist.integrity`.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function tarballIntegrity(bytes) {
  return `${INTEGRITY_ALGORITHM}-${createHash(INTEGRITY_ALGORITHM).update(bytes).digest('base64')}`;
}

/**
 * Returns the sha512 integrity of a tarball file.
 * @param {string} file
 * @returns {string}
 */
export function fileIntegrity(file) {
  return tarballIntegrity(readFileSync(file));
}

/**
 * Parses JSON, or returns `undefined` for text that is no JSON.
 * @param {string} text
 * @returns {unknown}
 */
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Returns the `error.code` of the JSON that `npm <command> --json` prints on a failure, or
 * `undefined` when the output holds none.
 * @param {unknown} output The parsed output.
 * @returns {unknown}
 */
function npmErrorCode(output) {
  if (typeof output !== 'object' || output === null || !('error' in output)) {
    return undefined;
  }
  const { error } = output;
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/**
 * Returns the integrity that `npm view <package>@<version> dist.integrity --json` reports, or
 * `null` when npm answers E404. Throws when npm does not start, on any other failure and on
 * output that holds no single sha512 integrity.
 * @param {NpmViewResult} result
 * @returns {string | null}
 */
export function registryIntegrity(result) {
  if (result.error !== undefined) {
    throw new Error(`could not run npm: ${result.error.message}`, { cause: result.error });
  }
  const text = result.stdout ?? '';
  const output = parseJson(text);
  if (result.status !== 0) {
    if (npmErrorCode(output) === NOT_FOUND_CODE) {
      return null;
    }
    const detail = (result.stderr ?? '').trim() || text.trim();
    throw new Error(`npm view failed with exit code ${result.status}: ${detail}`);
  }
  const values = Array.isArray(output) ? output : [output];
  const [integrity] = values;
  if (values.length !== 1 || typeof integrity !== 'string' || !INTEGRITY_PATTERN.test(integrity)) {
    throw new Error(`npm view printed no single sha512 integrity: ${text.trim()}`);
  }
  return integrity;
}

/**
 * Returns whether to publish a tarball: {@link PUBLISH} when npm does not hold the version, and
 * {@link SKIP} when npm holds it with the same integrity. Throws when npm holds the version with
 * another integrity, because the published package then differs from the release.
 * @param {string} spec `<package>@<version>`.
 * @param {string} local The integrity of the tarball to publish.
 * @param {string | null} registry The integrity that npm holds, or `null` when npm does not hold it.
 * @returns {typeof PUBLISH | typeof SKIP}
 */
export function publishAction(spec, local, registry) {
  if (registry === null) {
    return PUBLISH;
  }
  if (registry === local) {
    return SKIP;
  }
  throw new Error(
    `npm holds ${spec} with integrity ${registry}, which differs from the tarball of this run (${local}); release another version`,
  );
}

/**
 * Escapes the message of a GitHub Actions workflow command, so that a multi-line npm error stays
 * in one annotation (https://github.com/actions/toolkit/blob/main/packages/core/src/command.ts).
 * @param {string} message
 * @returns {string}
 */
function escapeCommandData(message) {
  return message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/**
 * Runs the command line and returns its exit code.
 * @param {string[]} args
 * @returns {number}
 */
function main(args) {
  const [name, version, tarball] = args;
  if (args.length !== 3 || !name || !version || !tarball) {
    stderr.write('Usage: node scripts/check-registry.mjs <package> <version> <tgz>\n');
    return 1;
  }
  const spec = `${name}@${version}`;
  try {
    const local = fileIntegrity(tarball);
    const result = spawnSync('npm', ['view', spec, INTEGRITY_FIELD, '--json'], {
      encoding: 'utf8',
    });
    const action = publishAction(spec, local, registryIntegrity(result));
    stderr.write(
      action === SKIP
        ? `::notice::npm already holds ${spec} with the integrity of this tarball; the publish step is skipped\n`
        : `npm does not hold ${spec} (${NOT_FOUND_CODE}); the publish step publishes it\n`,
    );
    stdout.write(`${action}\n`);
    return 0;
  } catch (error) {
    const message = `${spec}: ${error instanceof Error ? error.message : String(error)}`;
    stderr.write(`::error::${escapeCommandData(message)}\n`);
    return 1;
  }
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  exit(main(argv.slice(2)));
}
