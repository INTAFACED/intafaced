import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_COOKIE, LEAST_LEFT_MS, makeFounderReuse } from '../../apps/customer/tests/real-app/founder-reuse.mjs';

const BASE = 'http://127.0.0.1:4455';
const NOW = Date.parse('2026-12-18T04:00:00Z');
const MIN = 60_000;
const a = { file: '/w/J-one.pw.mjs', key: 'a', userId: 'founder-a', timeout: 90_000 };

function contextWhereEachCookieOpens(sessions, jar = []) {
  const asked = [];
  return {
    jar,
    asked,
    cookies: async () => [...jar],
    addCookies: async (c) => void jar.push(...c),
    clearCookies: async ({ name }) => void jar.splice(0, jar.length, ...jar.filter((c) => c.name !== name)),
    request: {
      get: async (url, options) => {
        asked.push([url, options.maxRedirects]);
        const s = sessions[jar.find((c) => c.name === CONSOLE_COOKIE)?.value];
        if (s === 'lost') throw new Error('console lost');
        return { ok: () => !!s, json: async () => s };
      },
    },
  };
}
const good = { userId: 'founder-a', csrf: 'x', expiresAt: new Date(NOW + 14 * MIN).toISOString() };
async function signedIn(cookies = [{ name: CONSOLE_COOKIE, value: 'one' }]) {
  const reuse = makeFounderReuse({ now: () => NOW });
  await reuse.keep(contextWhereEachCookieOpens({}, [{ name: 'device', value: 'd' }, ...cookies]), BASE, a);
  return reuse;
}

// Catches: a step that signs in again in its own file and waits out a 30-second code for the session it already had.
test('a later step of the same file takes its founder session, checked at the console, and nothing else', async () => {
  const reuse = await signedIn();
  for (let step = 0; step < 2; step++) {
    const c = contextWhereEachCookieOpens({ one: good });
    assert.equal(await reuse.take(c, BASE, a), true);
    assert.deepEqual(c.jar, [{ name: CONSOLE_COOKIE, value: 'one' }]);
    assert.deepEqual(c.asked, [[`${BASE}/api/session`, 0]]);
  }
});

// Catches: a step running on another file's, another founder's, an ended or a nearly spent session.
test('anything less than that founder’s live session in that file signs in for real, with no session left behind', async () => {
  const longStep = { ...a, timeout: 14 * MIN };
  const soon = { ...good, expiresAt: new Date(NOW + LEAST_LEFT_MS).toISOString() };
  for (const [why, sessions, at] of [
    ['signed out or refused', {}, a],
    ['console lost', { one: 'lost' }, a],
    ['someone else', { one: { ...good, userId: 'founder-b' } }, a],
    ['no write token', { one: { ...good, csrf: '' } }, a],
    ['nearly spent', { one: soon }, a],
    ['no end', { one: { ...good, expiresAt: 'bad' } }, a],
    ['shorter than the step may run', { one: good }, longStep],
    ['another file', { one: good }, { ...a, file: '/w/J-two.pw.mjs' }],
    ['the other founder', { one: good }, { ...a, key: 'b', userId: 'founder-b' }],
    ['outside a test', { one: good }, { ...a, file: null }],
    ['no known founder', { one: good }, { ...a, userId: undefined }],
  ]) {
    const reuse = await signedIn();
    const c = contextWhereEachCookieOpens(sessions, [{ name: 'device', value: 'd' }]);
    assert.equal(await reuse.take(c, BASE, at), false, why);
    assert.deepEqual(c.jar, [{ name: 'device', value: 'd' }], why);
  }
  for (const cookies of [
    [],
    [
      { name: CONSOLE_COOKIE, value: 'one' },
      { name: CONSOLE_COOKIE, value: 'two' },
    ],
  ])
    assert.equal(await (await signedIn(cookies)).take(contextWhereEachCookieOpens({ one: good }), BASE, a), false);
});

// Catches: a session found dead once being offered to every later step of the file.
test('a session that failed its check is dropped until the next real sign-in', async () => {
  const reuse = await signedIn();
  assert.equal(await reuse.take(contextWhereEachCookieOpens({}), BASE, a), false);
  const c = contextWhereEachCookieOpens({ one: good });
  assert.equal(await reuse.take(c, BASE, a), false);
  assert.deepEqual(c.asked, []);
  await reuse.keep(contextWhereEachCookieOpens({}, [{ name: CONSOLE_COOKIE, value: 'two' }]), BASE, a);
  assert.equal(await reuse.take(contextWhereEachCookieOpens({ two: good }), BASE, a), true);
});
