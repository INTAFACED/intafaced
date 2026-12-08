// The stack's proxy compresses service answers as production's nginx does (apps/customer/nginx.conf: gzip on, 1 KiB and
// up, its gzip_types), brotli where the browser takes it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import zlib from 'node:zlib';
import { apiEncoder, apiEncoding } from './static-encoding.mjs';

const json = (length) => ({ 'content-type': 'application/json; charset=utf-8', 'content-length': String(length) });

test('a JSON answer of 1 KiB or more goes out brotli, else gzip, as the browser takes it, and varies by Accept-Encoding', () => {
  assert.deepEqual(apiEncoding('GET', 200, json(37_000), 'gzip, deflate, br, zstd'), { encoding: 'br', vary: true });
  assert.deepEqual(apiEncoding('GET', 200, json(37_000), 'gzip'), { encoding: 'gzip', vary: true });
  assert.deepEqual(apiEncoding('GET', 200, json(37_000), 'br;q=0, gzip'), { encoding: 'gzip', vary: true });
  assert.deepEqual(apiEncoding('GET', 200, json(37_000), undefined), { encoding: null, vary: true });
  // a streamed answer of unknown length counts as long enough
  assert.deepEqual(apiEncoding('POST', 200, { 'content-type': 'application/json' }, 'br'), { encoding: 'br', vary: true });
});

test('a short answer, one with no body, one already encoded and one of another type go out as they came', () => {
  assert.equal(apiEncoding('GET', 200, json(1023), 'br').encoding, null);
  assert.equal(apiEncoding('HEAD', 200, json(37_000), 'br').encoding, null);
  assert.equal(apiEncoding('GET', 304, json(37_000), 'br').encoding, null);
  assert.equal(apiEncoding('GET', 204, json(37_000), 'br').encoding, null);
  assert.equal(apiEncoding('GET', 200, { ...json(37_000), 'content-encoding': 'gzip' }, 'br').encoding, null);
  assert.deepEqual(apiEncoding('GET', 200, { 'content-type': 'text/event-stream' }, 'br'), { encoding: null, vary: false });
  assert.deepEqual(apiEncoding('GET', 200, { 'content-type': 'image/png', 'content-length': '9000' }, 'br'), {
    encoding: null,
    vary: false,
  });
});

test('the encoder sends the answer whole, a fraction of its size', async () => {
  const body = Buffer.from(JSON.stringify({ value: Array.from({ length: 400 }, (_, i) => ({ symbol: `M${i}-PERP`, kind: 'perpetual' })) }));
  for (const encoding of ['br', 'gzip']) {
    const sent = await buffer(Readable.from([body]).pipe(apiEncoder(encoding)));
    const back = encoding === 'br' ? zlib.brotliDecompressSync(sent) : zlib.gunzipSync(sent);
    assert.deepEqual(back, body);
    assert.ok(sent.length < body.length / 5, `${encoding}: ${sent.length} of ${body.length}`);
  }
});

test('an answer for a browser that has already gone is dropped, and the proxy keeps running (#13192)', async () => {
  const { PassThrough } = await import('node:stream');
  const { sendEncoded } = await import('./static-encoding.mjs');
  const res = new PassThrough();
  res.destroy();
  const answer = Readable.from([Buffer.from('{"ok":true}')]);
  assert.doesNotThrow(() => sendEncoded(answer, 'gzip', res));
  // a live browser still gets the encoded answer
  const live = new PassThrough();
  sendEncoded(Readable.from([Buffer.from('{"ok":true}')]), 'gzip', live);
  assert.equal(zlib.gunzipSync(await buffer(live)).toString(), '{"ok":true}');
});
