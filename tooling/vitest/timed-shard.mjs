import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseSequencer } from 'vitest/node';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILE_SECONDS = resolve(ROOT, 'tooling/ci/test-file-seconds.json');

export function readFileWeights(file = FILE_SECONDS) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).files : {};
}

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

export class TimedShardSequencer extends BaseSequencer {
  async shard(files) {
    const { root, shard } = this.ctx.config;
    const dir = relative(ROOT, root).split('\\').join('/');
    const weights = readFileWeights()[dir] ?? {};
    const keyOf = (spec) => relative(root, spec.moduleId).split('\\').join('/');
    const chosen = new Set(pieceOf(files.map(keyOf), weights, shard.index, shard.count));
    return files.filter((spec) => chosen.has(keyOf(spec)));
  }
}
