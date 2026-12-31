#!/usr/bin/env node
/**
 * What people on the beta asked the app's search (⌘K) and it couldn't answer, most asked first. It says what to build next.
 *
 *   node tooling/beta/beta-asked.mjs             on the beta's machine
 *   node tooling/beta/beta-asked.mjs --days 7    only the last days
 *
 * The words have no amount, address or name in them, and nobody is told whose they were. The list stays on that machine and in the private repository.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DAY = 86_400_000;
/** The lines the beta's front wrote (`askedEvent` in beta-front.mjs), the older file first. A line that was cut off is left out. */
export function readAsked(file) {
  return [`${file}.1`, file]
    .flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n') : []))
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}
/** The same request in other small words is one line: how often, and when last. */
export function askedList(events, { now = Date.now(), days = Infinity } = {}) {
  const by = new Map();
  for (const { time, words } of events) {
    if (typeof words !== 'string' || !Number.isFinite(time) || now - time > days * DAY) continue;
    const key =
        words
          .replace(/[?!.,]+/g, '')
          .replace(/\b(?:please|pls|the|a|an|my|me|show|can i|how do i)\b/g, '')
          .replace(/\s+/g, ' ')
          .trim() || words,
      had = by.get(key);
    if (had) by.set(key, { words: time >= had.last ? words : had.words, times: had.times + 1, last: Math.max(had.last, time) });
    else by.set(key, { words, times: 1, last: time });
  }
  return [...by.values()].sort((a, b) => b.times - a.times || b.last - a.last);
}
export const askedText = (list) =>
  list.length
    ? list
        .map((x) => `${String(x.times).padStart(4)} ×  ${x.words}  (last ${new Date(x.last).toISOString().slice(0, 16).replace('T', ' ')})`)
        .join('\n')
    : 'Nobody has asked anything the search could not answer.';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--days'),
    days = at > 0 ? Number(process.argv[at + 1]) : Infinity;
  if (!(days > 0)) {
    console.error('--days takes a number, such as --days 7');
    process.exit(2);
  }
  console.log(askedText(askedList(readAsked(path.join(os.homedir(), '.intafaced', 'beta', 'asked.log')), { days })));
}
