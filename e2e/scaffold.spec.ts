/**
 * A project that create-prismdeck generates type-checks and builds. Tier 1 cannot hold it: it
 * runs the built scaffolder, the TypeScript compiler and a real `prismdeck build` against the
 * generated files.
 */
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from '@playwright/test';

const run = promisify(execFile);

const REPOSITORY = join(import.meta.dirname, '..');
const PRISMDECK = join(REPOSITORY, 'packages', 'prismdeck');
const SCAFFOLDER = join(REPOSITORY, 'packages', 'create-prismdeck', 'dist', 'index.js');
/** The scaffolding, the type check and the build together. */
const SCAFFOLD_TIMEOUT_MS = 180_000;
const PROJECT_NAME = 'deck';

/**
 * Links the workspace packages that the generated project depends on into its node_modules:
 * prismdeck, vite and typescript, with the `prismdeck` and `tsc` executables.
 */
async function linkWorkspace(project: string): Promise<void> {
  const modules = join(project, 'node_modules');
  const bin = join(modules, '.bin');
  await mkdir(bin, { recursive: true });
  await symlink(PRISMDECK, join(modules, 'prismdeck'), 'dir');
  await symlink(await realpath(join(PRISMDECK, 'node_modules', 'vite')), join(modules, 'vite'));
  await symlink(
    await realpath(join(REPOSITORY, 'node_modules', 'typescript')),
    join(modules, 'typescript'),
  );
  await symlink(join(modules, 'prismdeck', 'dist', 'cli', 'index.js'), join(bin, 'prismdeck'));
  await symlink(join(modules, 'typescript', 'bin', 'tsc'), join(bin, 'tsc'));
}

test('a generated project type-checks and builds', async () => {
  test.setTimeout(SCAFFOLD_TIMEOUT_MS);
  const workspace = await mkdtemp(join(tmpdir(), 'prismdeck-e2e-'));
  try {
    await run('node', [SCAFFOLDER, PROJECT_NAME, '--yes'], { cwd: workspace });
    const project = join(workspace, PROJECT_NAME);
    await linkWorkspace(project);

    await run('pnpm', ['run', 'typecheck'], { cwd: project });
    await run('pnpm', ['run', 'build'], { cwd: project });
    await access(join(project, 'dist', 'index.html'));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
