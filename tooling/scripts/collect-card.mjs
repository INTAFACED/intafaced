/** Local stand-in for the maker's print station. Run in the same stack slot as
 * the test issuer. There is deliberately no HTTP or customer/support route.
 * The terminal is the simulated card. Do not write its print to a log or pipe. */
import { localStackState } from './local-test-facts.mjs';
import { printOrder } from '../../packages/pretend-rails/src/maker.mjs';
import { readFileSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline/promises';

async function collect() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !['dev', 'test'].includes(process.env.APP_ENV)) return false;
  const root = path.join(localStackState(), 'data');
  const file = path.join(root, 'test-card-issuer.signing');
  const database = path.join(root, 'test-card-issuer.sqlite');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || !lstatSync(database).isFile()) return false;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const id = (await terminal.question('Collection reference: ')).trim();
    const db = new DatabaseSync(database, { readOnly: true });
    let print;
    try {
      print = printOrder(db, readFileSync(file), id);
    } finally {
      db.close();
    }
    if (!print) return false;
    process.stdout.write('\x1b[?1049h');
    try {
      await terminal.question('Simulated card · ' + print + '\nPress Enter when collected.');
    } finally {
      process.stdout.write('\x1b[?1049l');
    }
    return true;
  } finally {
    terminal.close();
  }
}
if (!(await collect().catch(() => false))) {
  process.stderr.write('Use a local test stack terminal and a reference ready for collection.\n');
  process.exitCode = 1;
}
