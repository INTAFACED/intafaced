import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OXLINT = join(HERE, '..', '..', '..', 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';

function linesHit(name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-unread-'));
  try {
    const rules = { 'garden/unread-is-not-empty': 'error' };
    writeFileSync(
      join(dir, '.oxlintrc.json'),
      JSON.stringify({ plugins: [], categories: { correctness: 'off' }, jsPlugins: [join(HERE, 'index.js')], rules }),
    );
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text.join('\n'));
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', name], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics.map((d) => d.labels[0].span.line);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SCREEN = 'apps/customer/src/features/trade/screen/futures/Planted.tsx';
const SERVICE = 'services/svc-trade/src/venue/planted.ts';

// Catches: a fee read the venue's rate limit holds shown as a fee that is not published; types pass, since both are null.
test('a screen that folds an unread answer into "none" fires; one that looks at the failure does not', skip, () => {
  const held = (after) => [
    'export function useOwnRates(perps: Market[], owner: string, needed: boolean) {',
    '  const tier = useVenueRead((signal) => venue.feeTier(owner, signal), owner, 60_000);',
    '  const own = needed ? (tier.data?.value.account?.perpetual ?? null) : null;',
    after,
    '}',
  ];
  assert.deepEqual(linesHit(SCREEN, held('  return withOwnRates(perps, own);')), [3]);
  assert.deepEqual(
    linesHit(SCREEN, held('  return { perps: withOwnRates(perps, own), wait: tier.data === null ? tier.failure : null };')),
    [],
  );
});

// Catches: an unread list handed to a function that decides on it, which cannot tell it from an empty one; types pass.
test('an unread list passed on as an empty one fires even where the screen shows the failure; a null passed on does not', skip, () => {
  const ticket = (given) => [
    'export function Ticket({ account, market }: Props) {',
    `  const tier = projectedVenueTier(market, ${given}, 'buy');`,
    '  return account.positions.failure ? <Failed /> : <Tier tier={tier} />;',
    '}',
  ];
  assert.deepEqual(linesHit(SCREEN, ticket('account.positions.data?.value ?? []')), [2]);
  assert.deepEqual(linesHit(SCREEN, ticket('account.positions.data?.value ?? null')), []);
});

// Catches: a background job taking a read the venue's budget refused for an empty account; types pass, since [] is a list.
test(
  'a service that answers a failed read with an empty one fires in each form; null, a catch that rethrows the rest and a parse do not',
  skip,
  () => {
    assert.deepEqual(
      linesHit(SERVICE, [
        'export async function caught(v: Venue) {',
        '  try {',
        '    return (await v.balances()).value;',
        '  } catch {',
        '    return [];',
        '  }',
        '}',
        'export const chained = (v: Venue) => v.fills().catch(() => []);',
        'export async function refused(get: Get) {',
        '  const res = await get();',
        '  if (!res.ok) return [];',
        '  return res.data;',
        '}',
        'export async function unknown(v: Venue) {',
        '  try {',
        '    return (await v.balances()).value;',
        '  } catch {',
        '    return null;',
        '  }',
        '}',
        'export async function assigned(v: Venue) {',
        '  let read: Read;',
        '  try {',
        '    read = await v.balances();',
        '  } catch {',
        '    read = { value: [], at: 0 };',
        '  }',
        '  return read;',
        '}',
        'export async function toldApart(sql: Sql) {',
        '  let rows: Row[];',
        '  try {',
        '    rows = await sql.insert();',
        '  } catch (e) {',
        "    if (codeOf(e) !== '23505') throw e;",
        '    rows = [];',
        '  }',
        '  return rows;',
        '}',
        'export function parsed(raw: string) {',
        '  try {',
        '    return JSON.parse(raw);',
        '  } catch {',
        '    return [];',
        '  }',
        '}',
      ]),
      [5, 8, 11, 26],
    );
  },
);
