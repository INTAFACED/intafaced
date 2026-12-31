#!/usr/bin/env node
/**
 * Packs the files of a built app once, so that nginx sends them as they lie there and packs nothing for each visitor (nginx.conf). Only the folders
 * whose locations there send them: a packed file elsewhere would have an address of its own.
 *
 *   node apps/customer/deployment/pack-files.mjs apps/customer/dist
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

export const FOLDERS = ['assets', 'brand', 'coins'];
const KINDS = /\.(?:js|css|svg|json)$/;
const MIN_BYTES = 1024;
const brotli = promisify(zlib.brotliCompress);
const run = promisify(execFile);
/** The program and not Node's own: Node packs faster and larger, at level 9 still larger than nginx did for each visitor. */
const gzip = async (file, size) => (await run('gzip', ['-9', '-n', '-c', file], { encoding: 'buffer', maxBuffer: size * 2 })).stdout;

async function packFile(file) {
  const plain = await fs.promises.readFile(file);
  if (plain.length < MIN_BYTES) return 0;
  const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT } = zlib.constants;
  const [br, gz] = await Promise.all([
    brotli(plain, { params: { [BROTLI_PARAM_QUALITY]: 11, [BROTLI_PARAM_SIZE_HINT]: plain.length } }),
    gzip(file, plain.length),
  ]);
  // Each has to be smaller than the next best. nginx makes the ETag from the size and the time, so no two of them may share a size.
  const kept = [];
  if (gz.length < plain.length) kept.push(['.gz', gz]);
  if (br.length < Math.min(gz.length, plain.length)) kept.push(['.br', br]);
  const { atime, mtime } = await fs.promises.stat(file);
  for (const [ending, bytes] of kept) {
    await fs.promises.writeFile(file + ending, bytes);
    await fs.promises.utimes(file + ending, atime, mtime);
  }
  return kept.length;
}

/** How many packed files it wrote. */
export async function packFiles(dist) {
  const files = FOLDERS.flatMap((folder) =>
    fs
      .readdirSync(path.join(dist, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && KINDS.test(entry.name))
      .map((entry) => path.join(entry.parentPath, entry.name)),
  );
  const written = await Promise.all(files.map(packFile));
  return written.reduce((sum, one) => sum + one, 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dist] = process.argv.slice(2);
  if (!dist) throw new Error('pack-files: name the built folder');
  console.log(`pack-files: ${await packFiles(dist)} packed files written`);
}
