#!/usr/bin/env node
import { buildProgram } from './program.js';
import { ConfigError } from '../config/config.js';

/** CLI entrypoint: build the program, parse argv, and handle top-level errors. */
async function main(): Promise<void> {
  const program = buildProgram();
  await program.parseAsync(process.argv);
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(`\nConfiguration error:\n${error.message}\n`);
  } else {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\nError: ${message}\n`);
  }
  process.exitCode = 1;
});
