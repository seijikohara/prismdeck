/** Copies the bundled template into a new project (spec §10). */
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The template that the package ships, one level above both `src/` and `dist/`. */
export const TEMPLATE_DIR: string = fileURLToPath(new URL('../template', import.meta.url));

/**
 * The template files stored under another name, mapped to the name they get in the project.
 * npm leaves `.gitignore` out of a published package, so the template holds `_gitignore`.
 */
export const RENAMED_FILES: { readonly _gitignore: '.gitignore' } = { _gitignore: '.gitignore' };

/**
 * The range of `vite` that the project gets. Templates cannot use the `catalog:` protocol
 * (https://pnpm.io/catalogs), so the scaffolder writes the range; a test keeps it equal to the
 * `vite` entry of the workspace catalog.
 */
export const VITE_RANGE = '^8.4.1';

const PACKAGE_JSON = 'package.json';
/** The indentation of the written `package.json`. */
const JSON_INDENT = 2;

/** The input of {@link scaffold}. */
export interface ScaffoldOptions {
  /** The directory of the new project; created when missing. */
  readonly targetDir: string;
  /** The `name` of the project's `package.json`. */
  readonly projectName: string;
  /** The version of prismdeck that the project depends on, as `^<version>`. */
  readonly version: string;
  /** The template to copy, normally {@link TEMPLATE_DIR}. */
  readonly templateDir: string;
}

const RENAMES: ReadonlyMap<string, string> = new Map(Object.entries(RENAMED_FILES));

async function copyTemplate(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  const entries = await readdir(from, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const source = join(from, entry.name);
      const target = join(to, RENAMES.get(entry.name) ?? entry.name);
      await (entry.isDirectory() ? copyTemplate(source, target) : copyFile(source, target));
    }),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function sortedByKey(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)));
}

/**
 * Copies `templateDir` into `targetDir`, renames the files of {@link RENAMED_FILES}, and writes
 * the project name, `prismdeck` `^<version>` and `vite` {@link VITE_RANGE} into `package.json`.
 * Files of the template replace files of the same name in `targetDir`; other files stay.
 */
export async function scaffold(options: ScaffoldOptions): Promise<void> {
  const { targetDir, projectName, version, templateDir } = options;
  await copyTemplate(templateDir, targetDir);
  const file = join(targetDir, PACKAGE_JSON);
  const pkg = recordOf(JSON.parse(await readFile(file, 'utf8')));
  const written = {
    ...pkg,
    name: projectName,
    dependencies: sortedByKey({ ...recordOf(pkg['dependencies']), prismdeck: `^${version}` }),
    devDependencies: sortedByKey({ ...recordOf(pkg['devDependencies']), vite: VITE_RANGE }),
  };
  await writeFile(file, `${JSON.stringify(written, null, JSON_INDENT)}\n`);
}
