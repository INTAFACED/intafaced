import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRoom } from './navigation';
import BASELINE from './route-literals-baseline.json';

/**
 * A page address written in code opens a room by its own name, never by an old name the table keeps only as an alias,
 * and never one no room opens: a renamed room left its old address in a link, a room list or a test, and the alias's
 * forward hid it (the look
 * gate and the demo world still opened /trade/perps; two keys still opened /trade/account). The room table (rooms/*.ts, read through findRoom) is the one list of addresses.
 *
 * Code that isn't a test holds none (two hand-kept lists of a room's old names are named in KEEPS_ALIASES). A test file
 * may hold no more than route-literals-baseline.json records for it, a count that only goes down.
 */
const REPO = resolve(__dirname, '../../../..');
const DIRS = ['apps/customer/src', 'apps/customer/tests', 'tooling/ci', 'tooling/bench', 'tooling/shots'];
/** The first part of a page address. Not `/account`: the services' own paths start with it (`/account/balance`). */
const DOORS = ['trade', 'money', 'more', 'pay', 'home', 'wallet', 'agents', 'academy'];
const LITERAL = new RegExp(`['"\`](/(?:${DOORS.join('|')})(?:/[A-Za-z0-9._~-]+)*)(?:[?#][^'"\`]*)?['"\`]`, 'g');
/** Files that list a room's old names on purpose: the table itself, and the lists that match an address before its forward. */
const KEEPS_ALIASES: Record<string, string> = {
  'apps/customer/src/app/desk-paths.ts': 'the desk is drawn for its old address too, before the forward lands',
  'apps/customer/src/app/feature-registry.ts': "a feature's paths name every address that opens it, old ones included",
};
const isTest = (file: string) => /\.(test|spec)\.|\.pw\.|^apps\/customer\/tests\/|\/render-record\//.test(file);

const walk = (dir: string, out: string[] = []): string[] => {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|mjs)$/.test(name)) out.push(path);
  }
  return out;
};

/** Every address in code that opens no room, or opens one only by an old name, as `file:line address (why)`. */
function staleAddresses(): { file: string; line: string }[] {
  const out: { file: string; line: string }[] = [];
  for (const dir of DIRS)
    for (const path of walk(join(REPO, dir))) {
      const file = relative(REPO, path);
      if (file.startsWith('apps/customer/src/app/rooms/') || file === 'apps/customer/src/app/route-literals.test.ts') continue;
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(LITERAL)) {
        const address = m[1]!;
        const room = findRoom(address);
        if (room && !room.alias) continue;
        const at = text.slice(0, m.index).split('\n').length;
        out.push({ file, line: `${file}:${at} ${address} (${room ? `an old name: write ${room.alias}` : 'no room opens it'})` });
      }
    }
  return out;
}

describe('page addresses in code', () => {
  const stale = staleAddresses();
  const baseline = BASELINE as Record<string, number>;

  // Catches: an old address left in code after a room's rename (the look gate's /trade/perps, the keys' /trade/account),
  // which its alias's forward hid.
  it('code that is not a test names every room by its own address', () => {
    expect(stale.filter((s) => !isTest(s.file) && !(s.file in KEEPS_ALIASES)).map((s) => s.line)).toEqual([]);
  });

  // Catches: a test opening a room by its old address (the desk-fit tests opened /trade/perps after the rename).
  it("a test file adds no old or unknown address past its baseline, and the baseline holds no count it doesn't need", () => {
    const counts: Record<string, number> = {};
    for (const s of stale) if (isTest(s.file)) counts[s.file] = (counts[s.file] ?? 0) + 1;
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (baseline[file] ?? 0))
      .map(([file]) =>
        stale
          .filter((s) => s.file === file)
          .map((s) => s.line)
          .join('\n'),
      );
    expect(over, "write the room's own address (the table in apps/customer/src/app/rooms)").toEqual([]);
    const loose = Object.entries(baseline)
      .filter(([file, n]) => n > (counts[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} → ${counts[file] ?? 0}`);
    expect(loose, 'lower these counts in route-literals-baseline.json').toEqual([]);
  });
});
