import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { everybody, lastKept, nginx, read } from './countries.mjs';

// Catches: a line of somebody else's list that says more than a country, which nginx would read as a setting.
test('only blocks with a country count, and unknown stays blank', () => {
  const all = read(['1.0.0.0/24,AU', '2001:200::/32,JP', '1.0.1.0/24,', '1.0.4.0/24,ZZ; } evil', 'x/8,DE', '1.0.5.0,DE', ''].join('\n'));
  assert.equal(
    nginx(all, '172.30.0.11'),
    'geo $caller_country {\n  default "";\n  proxy 172.30.0.11;\n  1.0.0.0/24 AU;\n  2001:200::/32 JP;\n}\n',
  );
});

const list = (country) => Array.from({ length: 300_000 }, (_, n) => `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}/32,${country}`).join('\n');
const sumOf = (text) => `${createHash('sha256').update(text).digest('hex')}  user-country-cidr.csv\n`;

// Catches: no new machine on a morning when the publisher's two files are a day apart, and a list that fits no checksum getting in instead.
test('when the pair of today does not fit, the newest kept pair that fits is taken, with its day', async (t) => {
  const [today, yesterday, older] = [list('AA'), list('BB'), list('CC')];
  const there = {
    'ip-location-db/releases/download/latest/user-country-cidr.csv': today,
    'ip-location-db/releases/download/checksum/user-country-cidr.csv.sha256': sumOf(yesterday),
    'intafaced/releases/download/countries-2027-01-01/user-country-cidr.csv': today,
    'intafaced/releases/download/countries-2027-01-01/user-country-cidr.csv.sha256': sumOf(yesterday),
    'intafaced/releases/download/countries-2026-12-31/user-country-cidr.csv': older,
    'intafaced/releases/download/countries-2026-12-31/user-country-cidr.csv.sha256': sumOf(older),
  };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const name = Object.keys(there).find((one) => String(url).endsWith(`/${one}`));
    return new Response(name ? there[name] : 'Not Found', { status: name ? 200 : 404 });
  });
  const now = Date.parse('2027-01-02T03:20:00Z');
  await assert.rejects(everybody(), /is not the one that was published/);
  const kept = await lastKept(now);
  assert.equal(kept.day, '2026-12-31');
  assert.deepEqual([kept.all.length, kept.all[0]], [300_000, ['10.0.0.0/32', 'CC']]);

  there['intafaced/releases/download/countries-2026-12-31/user-country-cidr.csv.sha256'] = sumOf(today);
  await assert.rejects(lastKept(now), /none of the last 10 days/);
});

// Catches: no new machine for an hour or more each morning, and a list nobody vouches for getting in instead.
test('a list newer than its checksum counts when GitHub wrote down the same sum for it', async (t) => {
  const text = list('AA');
  let digest = `sha256:${createHash('sha256').update(text).digest('hex')}`;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).startsWith('https://api.github.com/')) return Response.json({ assets: [{ name: 'user-country-cidr.csv', digest }] });
    return new Response(String(url).endsWith('.sha256') ? sumOf('the list of yesterday') : text);
  });
  assert.equal((await everybody()).length, 300_000);
  for (digest of [`sha256:${'0'.repeat(64)}`, null]) await assert.rejects(everybody(), /is not the one that was published/);
});
