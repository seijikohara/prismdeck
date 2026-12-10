/**
 * The `create-prismdeck [dir] [--yes]` command (spec §10). It asks for the project directory,
 * for confirmation before it writes into a non-empty directory, and whether to install the
 * dependencies now. `--yes`, or a stdin that is not a terminal, accepts the defaults without a
 * prompt and never writes into a non-empty directory.
 */
import { basename, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { cancel, confirm, intro, isCancel, outro, text } from '@clack/prompts';

import { DEFAULT_TARGET_DIR, isEmptyDir, toValidPackageName } from './names.ts';
import { detectPackageManager, type PackageManager } from './package-manager.ts';
import { scaffold, TEMPLATE_DIR } from './scaffold.ts';
import { VERSION } from './version.ts';

/** What the command reads from and writes to, so that tests can replace it. */
export interface CliContext {
  /** The directory that a relative target directory resolves against. */
  readonly cwd: string;
  /** Whether stdin and stdout are terminals; prompts run only when they are. */
  readonly isTTY: boolean;
  /** The `npm_config_user_agent` variable, which names the package manager. */
  readonly userAgent: string | undefined;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Installs the dependencies in `cwd` and resolves whether the install succeeded. */
  readonly install: (packageManager: PackageManager, cwd: string) => Promise<boolean>;
}

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;

/** The default answer of the install prompt, which `--yes` accepts. */
const INSTALL_BY_DEFAULT = false;

const USAGE = `Usage: create-prismdeck [dir] [--yes]

Creates a prismdeck project in dir (default: ${DEFAULT_TARGET_DIR}).

Options:
  -y, --yes   Accept the defaults without prompts: skip the install and never write into a
              non-empty directory
  -h, --help  Show this message`;

const MESSAGES = {
  intro: `create-prismdeck ${VERSION}`,
  directory: 'Project directory',
  notEmpty: 'Target directory is not empty',
  overwrite: (dir: string): string =>
    `${dir} is not empty. Write the template into it? Files with the same names are replaced.`,
  install: (packageManager: PackageManager): string =>
    `Install the dependencies with ${packageManager} now?`,
  installFailed: (packageManager: PackageManager): string =>
    `${packageManager} install failed. Run it again in the project directory.`,
  cancelled: 'Cancelled.',
  scaffoldFailed: (dir: string, reason: string): string =>
    `Could not create the project in ${dir}: ${reason}`,
  done: (dir: string): string => `Created a prismdeck project in ${dir}.`,
  nextSteps: 'Next steps:',
} as const;

/** A path that every shell reads as written, so it needs no quotes. */
const PLAIN_PATH_PATTERN = /^[\w./-]+$/;
const WINDOWS_PLATFORM: NodeJS.Platform = 'win32';
const SINGLE_QUOTE = "'";
/** Ends a single-quoted POSIX string, adds an escaped `'`, and starts a new single-quoted one. */
const ESCAPED_SINGLE_QUOTE = "'\\''";
/**
 * The characters that end a single-quoted PowerShell string: `'` and the typographic single
 * quotes U+2018 to U+201B. Inside the string, two of them in a row stand for the second one.
 */
const POWERSHELL_SINGLE_QUOTES = /['\u2018-\u201B]/g;

/**
 * A path in a shell command of the next steps. A path of letters, digits, `_`, `.`, `/` and `-`
 * stays as written. Any other path goes in single quotes, inside which neither a POSIX shell nor
 * PowerShell expands `$` or backticks. On POSIX each `'` in the path becomes `'\''`; on Windows
 * PowerShell reads the command, and each single quote character in the path is doubled.
 */
export function shellPath(path: string, platform: NodeJS.Platform): string {
  if (PLAIN_PATH_PATTERN.test(path)) {
    return path;
  }
  const escaped =
    platform === WINDOWS_PLATFORM
      ? path.replaceAll(POWERSHELL_SINGLE_QUOTES, (quote) => `${quote}${quote}`)
      : path.replaceAll(SINGLE_QUOTE, ESCAPED_SINGLE_QUOTE);
  return `${SINGLE_QUOTE}${escaped}${SINGLE_QUOTE}`;
}

interface ParsedArgs {
  readonly dir: string | undefined;
  readonly yes: boolean;
  readonly help: boolean;
}

function parseCliArgs(args: readonly string[]): ParsedArgs {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      yes: { type: 'boolean', short: 'y', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length > 1) {
    throw new Error(
      `Expected one directory, received ${positionals.length}: ${positionals.join(' ')}`,
    );
  }
  return { dir: positionals[0], yes: values.yes, help: values.help };
}

/** Asks for the project directory; `undefined` when the author cancels. */
async function askDirectory(): Promise<string | undefined> {
  const answer = await text({
    message: MESSAGES.directory,
    placeholder: DEFAULT_TARGET_DIR,
    defaultValue: DEFAULT_TARGET_DIR,
  });
  return isCancel(answer) ? undefined : answer.trim() || DEFAULT_TARGET_DIR;
}

/** Asks a yes-or-no question; `undefined` when the author cancels. */
async function ask(message: string, initialValue: boolean): Promise<boolean | undefined> {
  const answer = await confirm({ message, initialValue });
  return isCancel(answer) ? undefined : answer;
}

/** Runs the command with `args`, the arguments after the executable, and resolves the exit code. */
export async function runCli(args: readonly string[], context: CliContext): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseCliArgs(args);
  } catch (error) {
    context.stderr(error instanceof Error ? error.message : String(error));
    context.stderr(USAGE);
    return EXIT_FAILURE;
  }
  if (parsed.help) {
    context.stdout(USAGE);
    return EXIT_SUCCESS;
  }

  const interactive = context.isTTY && !parsed.yes;
  if (interactive) {
    intro(MESSAGES.intro);
  }
  const dir = parsed.dir ?? (interactive ? await askDirectory() : DEFAULT_TARGET_DIR);
  if (dir === undefined) {
    cancel(MESSAGES.cancelled);
    return EXIT_SUCCESS;
  }

  const targetDir = resolve(context.cwd, dir);
  const shownDir = relative(context.cwd, targetDir) || '.';
  if (!(await isEmptyDir(targetDir))) {
    if (!interactive) {
      context.stderr(`${MESSAGES.notEmpty}: ${shownDir}`);
      return EXIT_FAILURE;
    }
    const overwrite = await ask(MESSAGES.overwrite(shownDir), false);
    if (overwrite !== true) {
      cancel(MESSAGES.cancelled);
      return EXIT_SUCCESS;
    }
  }

  const packageManager = detectPackageManager(context.userAgent);
  const install = interactive
    ? await ask(MESSAGES.install(packageManager), INSTALL_BY_DEFAULT)
    : INSTALL_BY_DEFAULT;
  if (install === undefined) {
    cancel(MESSAGES.cancelled);
    return EXIT_SUCCESS;
  }

  try {
    await scaffold({
      targetDir,
      projectName: toValidPackageName(basename(targetDir)),
      version: VERSION,
      templateDir: TEMPLATE_DIR,
    });
  } catch (error) {
    // A file system error, such as EACCES, or a target path that is a file, ends the command.
    context.stderr(
      MESSAGES.scaffoldFailed(shownDir, error instanceof Error ? error.message : String(error)),
    );
    return EXIT_FAILURE;
  }
  const installed = install && (await context.install(packageManager, targetDir));
  if (install && !installed) {
    context.stderr(MESSAGES.installFailed(packageManager));
  }

  const steps = [
    ...(shownDir === '.' ? [] : [`cd ${shellPath(shownDir, process.platform)}`]),
    ...(installed ? [] : [`${packageManager} install`]),
    `${packageManager} run dev`,
  ];
  const summary = [
    MESSAGES.done(shownDir),
    '',
    MESSAGES.nextSteps,
    ...steps.map((step) => `  ${step}`),
  ].join('\n');
  if (interactive) {
    outro(summary);
  } else {
    context.stdout(summary);
  }
  return EXIT_SUCCESS;
}
