import * as world from '../../../apps/customer/tests/real-app/look-fixtures.mjs';

const result = (data) => ({ result: { data } });

export const { SIGNED_OUT, VIEW } = world;

function atFrozen(now, fn, arg) {
  const real = Date.now;
  Date.now = () => now;
  try {
    return fn(arg);
  } finally {
    Date.now = real;
  }
}

export function fixtureAnswer(href, method, body, { signedIn, now, plain = world.PLAIN ?? {}, plainRefused = world.PLAIN_REFUSED ?? {} }) {
  try {
    return answer(href, method, body, signedIn, now, plain, plainRefused);
  } catch {
    return null;
  }
}

function answer(href, method, body, signedIn, now, plain, plainRefused) {
  const { pathname, searchParams } = new URL(href);
  const trpc = pathname.match(/^\/api\/([a-z0-9-]+)\/trpc\/(.+)$/);
  if (trpc) {
    const [, module, procedure] = trpc.map(decodeURIComponent);
    if (procedure === 'auth.refresh') return module === 'identity' && signedIn ? { status: 200, json: result(world.session(now)) } : null;
    const key = procedure === 'workItems.list' ? procedure : `${module}:${procedure}`;
    const fn = Object.hasOwn(world.TRPC, key) ? world.TRPC[key] : null;
    if (!fn) return null;
    const input = method === 'GET' ? JSON.parse(searchParams.get('input') ?? 'null') : JSON.parse(body || 'null');
    return { status: 200, json: result(atFrozen(now, fn, input ?? undefined)) };
  }
  if (method === 'GET' && Object.hasOwn(plainRefused, pathname)) return plainRefused[pathname];
  if (method === 'GET' && Object.hasOwn(plain, pathname)) return { status: 200, json: atFrozen(now, plain[pathname]) };
  const rest = pathname.match(/^\/api\/v1\/(.+)$/);
  if (!rest || method !== 'GET') return null;
  const path = rest[1];
  if (path.startsWith('ohlcv/')) return { status: 200, json: atFrozen(now, world.REST['ohlcv/*'], decodeURIComponent(path.slice(6))) };
  if (Object.hasOwn(world.REST_REFUSED, path)) return world.REST_REFUSED[path];
  const fn = Object.hasOwn(world.REST, path) ? world.REST[path] : null;
  return fn ? { status: 200, json: atFrozen(now, fn) } : null;
}
