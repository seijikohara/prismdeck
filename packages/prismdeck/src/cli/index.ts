#!/usr/bin/env node
/** The `prismdeck` executable (spec §6). */
import { runCli } from './commands.ts';

await runCli(process.argv);
