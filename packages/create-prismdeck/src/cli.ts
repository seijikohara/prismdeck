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
  -y, --yes   Accept the defaults without prompts; never write into a non-empty directory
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
  done: (dir: string): string => `Created a prismdeck project in ${dir}.`,
  nextSteps: 'Next steps:',
} as const;

/** A path in a shell command, quoted when it holds characters that a shell treats specially. */
function shellPath(path: string): string {
  return /^[\w./-]+$/.test(path) ? path : JSON.stringify(path);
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

  await scaffold({
    targetDir,
    projectName: toValidPackageName(basename(targetDir)),
    version: VERSION,
    templateDir: TEMPLATE_DIR,
  });
  const installed = install && (await context.install(packageManager, targetDir));
  if (install && !installed) {
    context.stderr(MESSAGES.installFailed(packageManager));
  }

  const steps = [
    ...(shownDir === '.' ? [] : [`cd ${shellPath(shownDir)}`]),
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
