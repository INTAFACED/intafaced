import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import zlib from 'node:zlib';

test('an answer for a browser that has already gone is dropped, and the proxy keeps running (#13192)', async () => {
  const { PassThrough } = await import('node:stream');
  const { sendEncoded } = await import('./static-encoding.mjs');
  const res = new PassThrough();
  res.destroy();
  const answer = Readable.from([Buffer.from('{"ok":true}')]);
  assert.doesNotThrow(() => sendEncoded(answer, 'gzip', res));
  const live = new PassThrough();
  sendEncoded(Readable.from([Buffer.from('{"ok":true}')]), 'gzip', live);
  assert.equal(zlib.gunzipSync(await buffer(live)).toString(), '{"ok":true}');
});

test('encodedFiles skips eager warming by default, skips .map files, and caps its LRU cache', async () => {
  const { encodedFiles } = await import('./static-encoding.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-encoding-'));
  try {
    const chunkA = path.join(dir, 'a.js');
    const chunkB = path.join(dir, 'b.js');
    const mapFile = path.join(dir, 'a.js.map');
    // Incompressible-ish distinct payloads so compressed sizes are deterministic and exceed a small LRU cap.
    const makePayload = (seed) =>
      Array.from({ length: 400 }, (_, i) => `const v_${seed}_${i} = "${((i * 2654435761) ^ seed).toString(36)}";`).join('\n');
    fs.writeFileSync(chunkA, makePayload(1));
    fs.writeFileSync(chunkB, makePayload(2));
    fs.writeFileSync(mapFile, makePayload(3));

    const lazy = encodedFiles();
    assert.equal(await lazy.warm(dir), 0, 'default warm does not pre-compress assets at startup');
    assert.equal(lazy.stats().entries, 0);

    const mapRead = await lazy.read(mapFile, 'br, gzip');
    assert.equal(mapRead.encoding, null, 'sourcemaps are not compressed into the asset cache');

    const first = await lazy.read(chunkA, 'br, gzip');
    assert.equal(first.encoding, 'br');
    assert.equal(zlib.brotliDecompressSync(first.body).toString(), fs.readFileSync(chunkA, 'utf8'));

    // With a cap smaller than two compressed chunks, reading chunkB evicts chunkA.
    const cap = first.body.length + 64;
    const bounded = encodedFiles({ maxCacheBytes: cap });
    await bounded.read(chunkA, 'br');
    await bounded.read(chunkB, 'br');
    assert.ok(bounded.stats().bytes <= cap, `cache bytes ${bounded.stats().bytes} exceeds cap ${cap}`);
    assert.equal(bounded.stats().entries, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
