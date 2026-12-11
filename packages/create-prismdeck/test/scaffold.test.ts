import { access, chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { parse } from 'yaml';

import { runCli, shellPath, type CliContext } from '../src/cli.ts';
import { DEFAULT_TARGET_DIR } from '../src/names.ts';
import type { PackageManager } from '../src/package-manager.ts';
import { RENAMED_FILES, scaffold, TEMPLATE_DIR, VITE_RANGE } from '../src/scaffold.ts';
import { VERSION } from '../src/version.ts';

const WORKSPACE_FILE = new URL('../../../pnpm-workspace.yaml', import.meta.url);

let tmp: string;
const templateDir = TEMPLATE_DIR;
/** Directories of the current test made read-only, whose mode afterEach restores. */
const readOnlyDirs: string[] = [];

/** The mode of a directory that its owner can read, write and enter. */
const WRITABLE_DIR_MODE = 0o755;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'create-prismdeck-'));
});

afterEach(async () => {
  // The modes first: a read-only directory would keep `rm` from removing what is in it.
  await Promise.all(readOnlyDirs.splice(0).map((dir) => chmod(dir, WRITABLE_DIR_MODE)));
  await rm(tmp, { recursive: true, force: true });
});

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The mapping at `key` of `value`; fails the test when there is none. */
function recordAt(value: unknown, key: string): Record<string, unknown> {
  const field = isRecord(value) ? value[key] : undefined;
  if (!isRecord(field)) {
    throw new Error(`expected a mapping at ${key}`);
  }
  return field;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

interface FakeContext extends CliContext {
  readonly out: string[];
  readonly err: string[];
  readonly installs: { readonly packageManager: PackageManager; readonly cwd: string }[];
}

function fakeContext(isTTY = false): FakeContext {
  const out: string[] = [];
  const err: string[] = [];
  const installs: { packageManager: PackageManager; cwd: string }[] = [];
  return {
    cwd: tmp,
    isTTY,
    userAgent: 'pnpm/12.26.0 npm/? node/v26',
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    install: async (packageManager, cwd) => {
      installs.push({ packageManager, cwd });
      return true;
    },
    out,
    err,
    installs,
  };
}

test('copies the template, renames _gitignore and writes the versions', async () => {
  await scaffold({ targetDir: tmp, projectName: 'my-deck', version: '1.2.3', templateDir });
  const pkg = JSON.parse(await readFile(join(tmp, 'package.json'), 'utf8'));
  expect(pkg).toMatchObject({
    name: 'my-deck',
    dependencies: { prismdeck: '^1.2.3' },
    devDependencies: { vite: '^8.4.1' },
  });
  expect(await exists(join(tmp, '.gitignore'))).toBe(true);
  expect(await exists(join(tmp, '_gitignore'))).toBe(false);
});

test('copies every template file', async () => {
  await scaffold({ targetDir: tmp, projectName: 'my-deck', version: '1.2.3', templateDir });
  const expected = (await listFiles(templateDir))
    .map((file) => (file === '_gitignore' ? '.gitignore' : file))
    .toSorted();
  expect(await listFiles(tmp)).toEqual(expected);
  expect(expected).toEqual(
    expect.arrayContaining([
      '.claude/skills/prismdeck/SKILL.md',
      '.gitignore',
      'AGENTS.md',
      'CLAUDE.md',
      'deck.config.ts',
      'package.json',
      'public/.gitkeep',
      'slides.md',
      'tsconfig.json',
    ]),
  );
});

test('renames _gitignore to .gitignore', () => {
  expect(RENAMED_FILES).toEqual({ _gitignore: '.gitignore' });
});

test('creates a missing target directory', async () => {
  const targetDir = join(tmp, 'nested', 'deck');
  await scaffold({ targetDir, projectName: 'deck', version: '1.2.3', templateDir });
  expect(await exists(join(targetDir, 'slides.md'))).toBe(true);
});

test('keeps the vite range equal to the catalog of the workspace', async () => {
  const workspace: unknown = parse(await readFile(WORKSPACE_FILE, 'utf8'));
  const catalog = recordAt(workspace, 'catalog');
  expect(VITE_RANGE).toBe(catalog['vite']);
  const template = await readJson(join(templateDir, 'package.json'));
  expect(recordAt(template, 'devDependencies')).toEqual({ typescript: catalog['typescript'] });
});

test('--yes never writes into a non-empty directory', async () => {
  const context = fakeContext(true);
  await writeFile(join(tmp, 'notes.txt'), 'kept');
  const code = await runCli(['.', '--yes'], context);
  expect(code).toBe(1);
  expect(context.err.join('\n')).toContain('Target directory is not empty');
  expect(await listFiles(tmp)).toEqual(['notes.txt']);
  expect(await readFile(join(tmp, 'notes.txt'), 'utf8')).toBe('kept');
});

test('--yes creates the project without installing it', async () => {
  const context = fakeContext(true);
  const code = await runCli(['My Talk', '--yes'], context);
  expect(code).toBe(0);
  const pkg = await readJson(join(tmp, 'My Talk', 'package.json'));
  expect(pkg).toMatchObject({ name: 'my-talk' });
  expect(recordAt(pkg, 'dependencies')).toEqual({ prismdeck: `^${VERSION}` });
  expect(context.installs).toEqual([]);
  const output = context.out.join('\n');
  expect(output).toContain(`cd ${shellPath('My Talk', process.platform)}`);
  expect(output).toContain('pnpm install');
  expect(output).toContain('pnpm run dev');
});

test('runs without prompts when stdin is not a terminal', async () => {
  const context = fakeContext(false);
  const code = await runCli([], context);
  expect(code).toBe(0);
  const pkg = await readJson(join(tmp, DEFAULT_TARGET_DIR, 'package.json'));
  expect(pkg).toMatchObject({ name: DEFAULT_TARGET_DIR });
  expect(context.installs).toEqual([]);
});

test('names the project after the current directory for "."', async () => {
  const context = fakeContext(false);
  const code = await runCli(['.'], context);
  expect(code).toBe(0);
  const pkg = await readJson(join(tmp, 'package.json'));
  expect(pkg).toMatchObject({ name: expect.stringMatching(/^create-prismdeck-/) });
  expect(context.out.join('\n')).not.toContain('cd ');
});

test('rejects an unknown option', async () => {
  const context = fakeContext(false);
  const code = await runCli(['--force'], context);
  expect(code).toBe(1);
  expect(context.err.join('\n')).toContain('--force');
  expect(await listFiles(tmp)).toEqual([]);
});

test('prints the usage for --help', async () => {
  const context = fakeContext(false);
  const code = await runCli(['--help'], context);
  expect(code).toBe(0);
  const usage = context.out.join('\n');
  expect(usage).toContain('create-prismdeck [dir] [--yes]');
  expect(usage).toMatch(/--yes .*skip the install/);
  expect(await listFiles(tmp)).toEqual([]);
});

/** The mode of a directory that its owner can read and enter but not write. */
const READ_ONLY_DIR_MODE = 0o555;

test('reports a scaffold failure and exits with code 1', async ({ skip }) => {
  // Windows ignores the mode, and root writes into a read-only directory.
  skip(process.platform === 'win32' || process.getuid?.() === 0);
  const context = fakeContext(false);
  const locked = join(tmp, 'locked');
  await mkdir(locked);
  await chmod(locked, READ_ONLY_DIR_MODE);
  readOnlyDirs.push(locked);
  const code = await runCli([join('locked', 'deck')], context);
  expect(code).toBe(1);
  expect(context.err.join('\n')).toContain('EACCES');
  expect(context.out).toEqual([]);
});

test('leaves a path without special characters unquoted', () => {
  expect(shellPath('decks/my-deck_1.0', 'linux')).toBe('decks/my-deck_1.0');
});

test('quotes a path with single quotes on POSIX, so that a shell expands nothing in it', () => {
  expect(shellPath('My Talk', 'darwin')).toBe("'My Talk'");
  expect(shellPath('$HOME `id`', 'linux')).toBe("'$HOME `id`'");
  expect(shellPath("it's", 'linux')).toBe("'it'\\''s'");
});

test('quotes a path with single quotes on Windows, so that PowerShell expands nothing in it', () => {
  expect(shellPath('My Talk', 'win32')).toBe("'My Talk'");
  expect(shellPath('decks\\My Talk', 'win32')).toBe("'decks\\My Talk'");
  expect(shellPath('my$talk `id`', 'win32')).toBe("'my$talk `id`'");
  expect(shellPath("it's", 'win32')).toBe("'it''s'");
  expect(shellPath('it\u2019s', 'win32')).toBe("'it\u2019\u2019s'");
});
