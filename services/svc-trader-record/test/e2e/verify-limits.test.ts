import { request } from 'node:http';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { World } from '../support/world.js';

/** What one caller, or a few together, can cost the server by sending files to be checked. */
const MB = 1024 * 1024;
/** About what each of the page's examples takes to send. */
const EXAMPLE = 60_000;
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(async () => w?.stop());

/** Announces a file of so many bytes, sends its beginning and rests. `status`: once the server has answered. */
function upload(announced: number, localAddress = '127.0.0.1') {
  const at = { status: 0, code: '', isOver: false, hangUp: () => void req.destroy() };
  const headers = { 'content-type': 'application/json', 'content-length': announced };
  const req = request(`${w.service.url}/v1/verify`, { method: 'POST', localAddress, headers }, (res) => {
    let text = '';
    res.on('data', (chunk: Buffer) => (text += chunk.toString()));
    res.on('end', () => Object.assign(at, { status: res.statusCode, code: JSON.parse(text).code }));
  });
  req.on('error', () => undefined);
  req.on('close', () => (at.isOver = true));
  req.write('{"fileBase64":"');
  return at;
}
/** A whole file that takes so many bytes to send, and the status of the answer. */
const check = async (localAddress: string, bytes = EXAMPLE): Promise<number> => {
  const body = `{"fileBase64":"${'A'.repeat(Math.floor(bytes / 4) * 4)}"}`;
  return new Promise((resolve, reject) => {
    const headers = { 'content-type': 'application/json', 'content-length': body.length };
    const req = request(`${w.service.url}/v1/verify`, { method: 'POST', localAddress, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end(body);
  });
};

it('a file above 36 MB is refused by its announced size, and one of 36 MB is checked', async () => {
  await w.start();
  const large = upload(49 * MB);
  await vi.waitFor(() => expect([large.status, large.code]).toEqual([413, 'trader_record.file_too_large']), { timeout: 20_000 });
  large.hangUp();
  const { status, body } = await w.call('/v1/verify', { fileBase64: Buffer.alloc(36 * MB, 'a').toString('base64') });
  expect([status, body.genuine]).toEqual([200, false]);
  await w.service.kill();
});

it('one large file for each caller and three in all, small ones beside them, and whoever hangs up makes room', async () => {
  await w.start();
  const [first, ...others] = ['127.0.0.1', '127.0.0.2', '127.0.0.3'].map((address) => upload(48 * MB, address));
  await vi.waitFor(async () => expect(await check('127.0.0.4', 30 * MB)).toBe(503), { timeout: 20_000 });
  // As a page does that has two examples checked when it opens.
  expect(await Promise.all([check('127.0.0.2'), check('127.0.0.2')])).toEqual([200, 200]);
  first!.hangUp();
  await vi.waitFor(async () => expect(await check('127.0.0.4', 30 * MB)).toBe(200), { timeout: 20_000 });
  expect(await check('127.0.0.2', 30 * MB)).toBe(503);
  for (const each of others) each.hangUp();
  await w.service.kill();
});

it('small files have room of their own, which has an end as well', async () => {
  await w.start();
  // Each just small enough. 16 MB for one caller, 48 MB for all.
  const many = (address: string, count: number) => Array.from({ length: count }, () => upload(MB, address));
  const open = many('127.0.0.1', 16);
  await vi.waitFor(async () => expect(await check('127.0.0.1')).toBe(503), { timeout: 20_000 });
  expect([await check('127.0.0.2'), await check('127.0.0.1', 30 * MB)]).toEqual([200, 200]);
  open.push(...many('127.0.0.2', 16), ...many('127.0.0.3', 16));
  await vi.waitFor(async () => expect(await check('127.0.0.4')).toBe(503), { timeout: 20_000 });
  expect(await check('127.0.0.4', 30 * MB)).toBe(200);
  open[0]!.hangUp();
  await vi.waitFor(async () => expect(await check('127.0.0.4')).toBe(200), { timeout: 20_000 });
  for (const each of open) each.hangUp();
  await w.service.kill();
});

it('an upload that falls silent is ended after half a minute', async () => {
  await w.start();
  const silent = upload(40 * MB);
  await vi.waitFor(async () => expect(await check('127.0.0.1', 30 * MB)).toBe(503), { timeout: 20_000 });
  expect(silent.isOver).toBe(false);
  await vi.waitFor(() => expect(silent.isOver).toBe(true), { timeout: 90_000, interval: 500 });
  await vi.waitFor(async () => expect(await check('127.0.0.1', 30 * MB)).toBe(200), { timeout: 20_000 });
  await w.service.kill();
});

it('each caller has 60 large files an hour, and small ones don’t count', async () => {
  await w.start();
  for (let i = 0; i < 60; i++) expect(await check('127.0.0.1', 1.5 * MB)).toBe(200);
  expect(await check('127.0.0.1', 1.5 * MB)).toBe(429);
  expect(await check('127.0.0.1')).toBe(200);
  expect(await check('127.0.0.2', 1.5 * MB)).toBe(200);
  await w.service.kill();
});
