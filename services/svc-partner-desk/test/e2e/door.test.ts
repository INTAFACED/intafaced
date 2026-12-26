/** Behind a front door: it takes `Authorization` away, and every request comes from its own address. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { addressOf, call, newWallet } from '../support/client.js';
import { World } from '../support/world.js';

let world: World;
beforeAll(async () => {
  world = await World.open({ PARTNER_DESK_FRONT_DOOR: '127.0.0.1', PARTNER_DESK_OPEN_CALLS_PER_MINUTE: '20' });
});
afterAll(() => world?.close());

const ask = async (path: string, headers: Record<string, string> = {}, body?: object) => {
  const res = await fetch(world.serviceUrl + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

it('a session works in x-partner-desk-key, and two different ones in one request are none', async () => {
  const wallet = newWallet();
  const from = { 'x-forwarded-for': '203.0.113.1' };
  const { nonce, message } = await call<{ nonce: string; message: string }>(
    world.serviceUrl,
    'POST',
    '/v1/session/challenge',
    { address: wallet.address },
    from,
  );
  const signature = await wallet.signMessage({ message });
  const { token } = await call<{ token: string }>(world.serviceUrl, 'POST', '/v1/session', { nonce, signature }, from);
  expect(await ask('/v1/me', { 'x-partner-desk-key': token })).toMatchObject({ status: 200, body: { address: addressOf(wallet) } });
  expect(await ask('/v1/me', { authorization: `Bearer ${token}` })).toMatchObject({ status: 200 });
  const other = `${token.startsWith('A') ? 'B' : 'A'}${token.slice(1)}`;
  expect(await ask('/v1/me', { 'x-partner-desk-key': token, authorization: `Bearer ${other}` })).toMatchObject({ status: 401 });
  expect(await ask('/v1/session/end', { 'x-partner-desk-key': token }, {})).toMatchObject({ status: 200, body: { ended: true } });
  expect(await ask('/v1/me', { 'x-partner-desk-key': token })).toMatchObject({ status: 401 });
});

it('every refusal has its name at the top as well', async () => {
  for (const [path, headers, body, status, code] of [
    ['/v1/me', {}, undefined, 401, 'session.required'],
    ['/v1/session/challenge', { 'x-forwarded-for': '203.0.113.2' }, { address: 'x' }, 400, 'request.invalid'],
    ['/v1/nowhere', {}, undefined, 404, 'request.not_found'],
  ] as const)
    expect(await ask(path, headers, body)).toMatchObject({ status, body: { code, error: { code, message: expect.any(String) } } });
});

it('who is not signed in has a number of calls a minute, each caller their own, and nobody can name a new address each time', async () => {
  const open = async (forwarded: string) => (await ask('/v1/invites/none', { 'x-forwarded-for': forwarded })).body.code;
  // Across the end of a minute there can be twice as many.
  const many = async (of: (n: number) => string) => {
    const codes = await Promise.all(Array.from({ length: 41 }, (_, n) => open(of(n))));
    return codes.filter((c) => c === 'caller.too_many_requests').length;
  };
  expect(await many(() => '198.51.100.7')).toBeGreaterThan(0);
  // What stands before the door's own entry came from outside.
  expect(await many((n) => `192.0.2.${n}, 198.51.100.8`)).toBeGreaterThan(0);
  expect(await open('198.51.100.9')).toBe('invite.not_found');
  expect(await ask('/health')).toMatchObject({ status: 200, body: { ok: true } });
});

it('the page comes with everything it needs, and may ask nobody but us and the exchange', async () => {
  const get = (path: string) => fetch(world.serviceUrl + path);
  const page = await get('/');
  expect(page.headers.get('content-type')).toContain('text/html');
  const policy = page.headers.get('content-security-policy') ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
  const named = [...(await page.text()).matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]!);
  expect(named).toEqual(expect.arrayContaining(['/page.js', '/page.css']));
  const styles = await (await get('/page.css')).text();
  for (const path of [...named, ...[...styles.matchAll(/url\(["']?(\/[^"')]+)/g)].map((m) => m[1]!)])
    expect((await get(path)).status, path).toBe(200);
});
