#!/usr/bin/env node

// The `eavexa` command from before the rename: the same CLI under its old name.
// The hint goes to a person at a terminal only — scripts that read stderr (it
// carries the JSON error line) see exactly what they saw before.
if (process.stderr.isTTY) {
  process.stderr.write('"eavexa" is now "eakomadori"; the old command still works but is deprecated.\n');
}

await import('./cli.js');
