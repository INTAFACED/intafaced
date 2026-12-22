import assert from 'node:assert/strict';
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
