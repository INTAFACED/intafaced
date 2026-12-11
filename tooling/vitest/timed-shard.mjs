// TIMED SHARD — how a package's test files are split into pieces when CI runs it as `vitest --shard=<k>/<m>`
// (tooling/ci/test-shards.mjs SPLIT): by each file's measured seconds, not by file count.
//
// vitest's own shard sorts the files by a hash of their path and cuts the list into m equal counts, so a piece's time
// is luck: svc-pay's three pieces took 126, 154 and 215 s (run 47816144842, #14537), and the slowest piece holds the
// Tests job. Here every piece packs the same file list, heaviest file first into the lightest piece, with the weights
// in tooling/ci/test-file-seconds.json (written by tooling/ci/test-seconds.mjs from main's job logs). A file not
// measured yet weighs the median of its package's measured files (1 when none is), so a new file still lands in one
// piece. The packing is deterministic and every piece sees the same files, so the pieces together still run each file
// exactly once. Only `shard` changes: the order inside a run stays vitest's own.
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseSequencer } from 'vitest/node';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILE_SECONDS = resolve(ROOT, 'tooling/ci/test-file-seconds.json');

/** The measured milliseconds of each test file: { '<package dir>': { '<file, from the package dir>': ms } }. */
export function readFileWeights(file = FILE_SECONDS) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).files : {};
}

/**
 * The files of piece `index` (1-based) of `count`: `keys` packed heaviest first into the lightest piece, ties by name,
 * so the same keys always give the same pieces. `weights` maps a key to its ms; an unmeasured key weighs the median of
 * the measured ones here.
 */
export function pieceOf(keys, weights, index, count) {
  const known = keys
    .map((k) => weights[k])
    .filter((w) => typeof w === 'number')
    .sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weigh = (k) => (typeof weights[k] === 'number' ? weights[k] : fallback);
  const pieces = Array.from({ length: count }, () => ({ weight: 0, keys: [] }));
  const order = [...new Set(keys)].sort((a, b) => weigh(b) - weigh(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const k of order) {
    let lightest = pieces[0];
    for (const p of pieces) if (p.weight < lightest.weight) lightest = p;
    lightest.weight += weigh(k);
    lightest.keys.push(k);
  }
  return pieces[index - 1].keys;
}

/** vitest's sequencer with `shard` packing by measured time (`sequence.sequencer`, set in tooling/vitest/budget.mjs). */
export class TimedShardSequencer extends BaseSequencer {
  async shard(files) {
    const { root, shard } = this.ctx.config;
    const dir = relative(ROOT, root).split('\\').join('/');
    const weights = readFileWeights()[dir] ?? {};
    const keyOf = (spec) => relative(root, spec.moduleId).split('\\').join('/');
    // One entry per file; a file in two projects stays one key, and every spec of a chosen key runs.
    const chosen = new Set(pieceOf(files.map(keyOf), weights, shard.index, shard.count));
    return files.filter((spec) => chosen.has(keyOf(spec)));
  }
}
