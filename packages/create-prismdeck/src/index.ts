#!/usr/bin/env node
/** The `create-prismdeck` executable (spec §10), which `pnpm create prismdeck` runs. */
import { isatty } from 'node:tty';

import { runCli } from './cli.ts';
import { installDependencies } from './package-manager.ts';

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  isTTY: isatty(process.stdin.fd) && isatty(process.stdout.fd),
  userAgent: process.env['npm_config_user_agent'],
  stdout: (text) => {
    process.stdout.write(`${text}\n`);
  },
  stderr: (text) => {
    process.stderr.write(`${text}\n`);
  },
  install: installDependencies,
});
