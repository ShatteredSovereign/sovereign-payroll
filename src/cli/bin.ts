#!/usr/bin/env node
/** Executable entry point for the standalone spay / sovereign-payroll CLI. */
import { runCli } from './main.ts';

const argv = process.argv.slice(2);
const code = await runCli(argv, {
  stdout: (t) => {
    process.stdout.write(t + '\n');
  },
  stderr: (t) => {
    process.stderr.write(t + '\n');
  },
  facts: {
    stdoutIsTty: process.stdout.isTTY ? true : false,
    stdinIsTty: process.stdin.isTTY ? true : false,
    env: process.env,
    argv,
  },
  isStderrTty: process.stderr.isTTY ? true : false,
});
if (code !== 0) {
  process.exitCode = code;
}
