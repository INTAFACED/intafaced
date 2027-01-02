#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REAL_APP = path.join(REPO, 'apps', 'customer', 'tests', 'real-app');

const CALL = /\bhyperliquidForThisFile\s*\(/g;
const NAMED = /\bhyperliquidForThisFile\s*\(\s*test\s*,\s*(['"])([A-Za-z0-9][A-Za-z0-9._-]*)\1\s*\)/g;

export function optIn(name, text) {
  const calls = text.match(CALL)?.length ?? 0;
  if (calls === 0) return null;
  const named = [...text.matchAll(NAMED)].map((m) => m[2]);
  if (calls !== 1 || named.length !== 1)
    throw new Error(`${name}: call hyperliquidForThisFile(test, '<recording>') exactly once, with the recording's name written out`);
  const stem = path.basename(name).replace(/\.pw\.mjs$/, '');
  if (named[0] !== stem)
    throw new Error(`${name}: name its recording after the file, hyperliquidForThisFile(test, '${stem}'), not '${named[0]}'`);
  return named[0];
}

export function optedInFiles(dir = REAL_APP, read = (f) => fs.readFileSync(path.join(dir, f), 'utf8')) {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('-venue.pw.mjs'))
    .sort()
    .filter((f) => optIn(f, read(f)) !== null);
}

/** The files a run by hand names, out of those that opt in: any other name is refused, never left out. None named: all of them. */
export function chosenFiles(asked, optedIn) {
  const names = asked.split(/[\s,]+/).filter(Boolean);
  for (const name of names) if (!optedIn.includes(name)) throw new Error(`${name} is no venue file that opts in: ${optedIn.join(', ')}`);
  return names.length === 0 ? optedIn : optedIn.filter((name) => names.includes(name));
}

/**
 * External: the exchange lets one address ask 1,200 a minute, and the walks ask it for an hour's worth. So they run on three machines at once, each with a
 * TEST wallet of its own, because a walk reads its wallet to the cent and another one may not move it meanwhile. Whatever isn't named here runs
 * with the first wallet, which also holds the coins on Arbitrum Sepolia that a deposit is paid from.
 */
export const WALLETS = [1, 2, 3];
const WALLET_OF = {
  'next-hl-exits-venue.pw.mjs': 2,
  'next-margin-hl-venue.pw.mjs': 2,
  'next-hl-venue.pw.mjs': 3,
  'next-hl-phone-venue.pw.mjs': 3,
};
export const filesWithWallet = (wallet, files) => files.filter((name) => (WALLET_OF[name] ?? 1) === wallet);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, asked = '', wallet = ''] = process.argv.slice(2);
  if (cmd !== 'files' || (wallet !== '' && !WALLETS.includes(Number(wallet)))) {
    console.error(`usage: node tooling/ci/hl-venue-daily.mjs files ['<file> <file>' [${WALLETS.join('|')}]]`);
    process.exit(2);
  }
  const files = chosenFiles(asked, optedInFiles());
  process.stdout.write((wallet === '' ? files : filesWithWallet(Number(wallet), files)).join(' '));
}
