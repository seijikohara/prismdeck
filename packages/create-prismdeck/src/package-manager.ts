/** The package manager that runs the scaffolder, and the install in the new project. */
import { spawn } from 'node:child_process';

/** The package managers that the scaffolder recognizes. */
const PACKAGE_MANAGERS: readonly ['pnpm', 'npm', 'yarn', 'bun'] = ['pnpm', 'npm', 'yarn', 'bun'];

export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** The package manager when the user agent names none that the scaffolder recognizes. */
const FALLBACK_PACKAGE_MANAGER: PackageManager = 'npm';

function isPackageManager(name: string): name is PackageManager {
  return (PACKAGE_MANAGERS as readonly string[]).includes(name);
}

/**
 * The package manager named by `userAgent`, the `npm_config_user_agent` variable that package
 * managers set, such as `pnpm/12.26.0 npm/? node/v26`; `npm` when it names none of
 * {@link PACKAGE_MANAGERS}.
 */
export function detectPackageManager(userAgent: string | undefined): PackageManager {
  const name = userAgent?.split(' ')[0]?.split('/')[0] ?? '';
  return isPackageManager(name) ? name : FALLBACK_PACKAGE_MANAGER;
}

/**
 * Runs `<packageManager> install` in `cwd` with the terminal attached, and resolves whether it
 * exited with code 0.
 */
export function installDependencies(packageManager: PackageManager, cwd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(packageManager, ['install'], {
      cwd,
      stdio: 'inherit',
      // Package managers on Windows are `.cmd` files, which only a shell runs.
      shell: process.platform === 'win32',
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}
