// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'services/svc-trade/src/venue/';
const PLANTS = {
  ready: ['user-venue-door.ts', /\n    if \(!existing\?\.signature\) await this\.assertKeyKeepsStops[^\n]*/, ''],
  sent: ['user-venue-door.ts', /\n          this\.assertKeyKeepsStops\([^\n]*/, ''],
  even: ['protections.ts', /\n    onlyThePersonLoosens\(principal, resting\.some\(isCloser\)\);/, ''],
  first: [
    'stops-by-key.ts',
    /\(one\.trigger\.price === other\.trigger\.price && [^\n]*\)\);/,
    'one.trigger.price === other.trigger.price;',
  ],
  room: ['stops-by-key.ts', /return room >= had \|\|[^\n]*/, 'return room >= had || true;'],
  twice: ['stops-by-key.ts', /\n\s+\.filter\(\(one\) => !stops\.some[^\n]*/, ''],
  place: ['stops-by-key.ts', /\n    if \(before\.some\(\(one\) => isInPlaceOf[^\n]*/, ''],
  off: ['stops-by-key.ts', /return runs === null \|\| .*/, 'return true;'],
  lost: ['user-venue-door.ts', /Math\.max\(0, \.\.\.mayRun\)/, '0'],
  past: ['user-venue-door.ts', /return at > this\.deps\.now\(\)\.getTime\(\)/, 'return at > 0'],
  timer: ['stops-by-key.ts', /intent\.kind !== 'schedule_cancel' \|\| intent\.time === null/, 'true'],
};
const [file, what, instead] = PLANTS[process.argv[2]];
const text = readFileSync(SRC + file, 'utf8');
if (!what.test(text)) throw new Error(`${file}: not there`);
writeFileSync(SRC + file, text.replace(what, instead));
