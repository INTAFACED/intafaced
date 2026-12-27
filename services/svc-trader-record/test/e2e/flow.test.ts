import { createHash, createPublicKey, verify } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { CLOSES } from '../support/answers.js';
import { DAY, DEX_COIN, endOf, num, SPOT, str, Trader } from '../support/trader.js';
import { accountsIn, readCsv, readPdf } from '../support/read-back.js';
import { amountOf, checkPrinted, compare } from '../support/truth.js';
import { World } from '../support/world.js';

/** The whole flow through the HTTP API: address in, signed file out, file checked, changed file refused. */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const VERGEX = '0x891dc6f05ad47a3c1a05da55e7a7517971faaf0d';
const NAMELESS = `0x${'d'.repeat(40)}`;

/** A bit of everything: two apps, one of them unknown, a perp of another deployer, a coin, funding, a TWAP, transfers, a liquidation. */
const trader = new Trader('f10')
  .activation(at(10, 1))
  .deposit(at(10, 1), '5000')
  .trade(at(10, 5), 'BTC', 'B', '60000', '0.03333', { appBps: '5', app: VERGEX })
  .trade(at(9, 5), 'BTC', 'B', '60001', '0.01', { appBps: '5', app: VERGEX, crossed: false })
  .trade(at(9, 6), 'BTC', 'A', '61000', '0.04333', { appBps: '10', app: NAMELESS })
  .trade(at(8, 5), DEX_COIN, 'A', '250.5', '3')
  .trade(at(8, 90), DEX_COIN, 'B', '251.25', '3', { appBps: '10' })
  .trade(at(7, 1), SPOT, 'B', '20', '10')
  .send(at(7, 2), 'HYPE', '1.5', '30', 2)
  .trade(at(6, 1), 'ETH', 'B', '3000', '0.5', { twap: 3 })
  .trade(at(6, 2), 'ETH', 'B', '3001', '0.5', { twap: 3 })
  .withdraw(at(5, 5), '500')
  .trade(at(4, 1), 'ETH', 'A', '3100', '0.7')
  .trade(at(4, 200), 'ETH', 'A', '2900', '0.3', { liquidated: true })
  .trade(at(3, 0), 'ETH', 'B', '2950', '0.1', { appBps: '10' })
  .trade(at(3, 0.5), 'ETH', 'A', '2960', '0.1', { appBps: '10', trigger: true, app: NAMELESS })
  .trade(at(3, 1), SPOT, 'A', '21', '2');

beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
  await w.put(trader.account());
});
afterAll(() => w?.stop());

it('address in, signed file out: every total and every row is what really happened', async () => {
  const r = await w.result(trader.address.toUpperCase().replace('0X', '0x'));
  // One look is enough for somebody new whose list goes back to the first deposit: nobody waits two minutes for a second one.
  expect((await w.reads()).filter((type) => type === 'webData2')).toHaveLength(1);
  expect(r.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
  expect(r).toMatchObject({ completeness: 'complete', signable: true, noFile: null, overviews: [] });
  expect(r.checks.map((c) => c.name)).toEqual(['entries', 'trades', 'money', 'results', 'volume', 'fees', 'funding', 'transfers', 'start']);
  const events = await w.events(r.id);
  expect(events).toHaveLength(r.events);
  expect(compare({ result: r, rows: events }, trader, CLOSES)).toEqual({ wrong: [], stated: [] });

  expect(amountOf(r, 'USDC', 'paid_in')).toBe('5000');
  expect(amountOf(r, 'USDC', 'transfer_fees')).toBe('-2');
  expect(r.totals.accounts.map((a) => a.coin)).toEqual(['USDC', 'HYPE']);

  // Money is there before it is spent: the first row is the deposit, and no balance is below nothing.
  expect(events[0]).toMatchObject({ type: 'deposit', change: '5000', balanceAfter: '5000' });
  expect(events.filter((e) => e.balanceAfter?.startsWith('-'))).toEqual([]);
  // Row by row the balance follows from the one before it.
  const held = new Map<string, bigint>();
  for (const row of events)
    if (row.token !== null) {
      held.set(row.token, (held.get(row.token) ?? 0n) + num18(row.change!));
      expect(num18(row.balanceAfter!)).toBe(held.get(row.token));
    }

  // Named by the order that was signed or by the app's own file, and by a name only where that comes from a public source.
  expect(r.apps).toHaveLength(3);
  expect(r.apps.find((a) => a.address === VERGEX)).toMatchObject({
    name: 'vergex',
    trades: 2,
    source: expect.stringContaining('DefiLlama'),
  });
  expect(r.apps.find((a) => a.address === NAMELESS)).toMatchObject({ name: null, trades: 2 });
  expect(r.apps.find((a) => a.address === `0x${'8'.repeat(40)}`)).toMatchObject({ name: null, trades: 2 });
  expect(r.apps.reduce((sum, a) => sum + num(a.fees), 0n)).toBe(trader.expected.appFees);
});

it('the comparison is over the same trades on both sides, and says what it left out', async () => {
  const r = await w.result(trader.address);
  // 3 basis points on perps, 8 on the one spot sale. The spot purchase and the liquidation count on neither side.
  const spotSale = num('42');
  const liquidated = num('870');
  const perps = trader.expected.traded - spotSale - num('200') - liquidated;
  const withUs = (perps * 30n + spotSale * 80n) / 100_000n;
  const paid = trader.expected.appFees;
  expect(r.comparison).toMatchObject({
    state: 'ready',
    feeOf: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    trades: trader.expected.trades - 2,
    leftOut: { trades: 2, appFees: '0' },
    paidToApps: str(paid),
    withUs: str(withUs),
    difference: str(paid - withUs),
  });
  expect((r.comparison as { says: string }).says).toContain('2 trades are left out on both sides, with $0.00 in app fees');
});

const printedOf = (pdf: Buffer): string =>
  [...pdf.toString('latin1').matchAll(/\/Length (\d+) [^\n]*\nstream\n/g)]
    .map((m) => inflateSync(pdf.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1'))
    .join('\n')
    .replaceAll(/\\([()\\])/g, '$1');

it('both files are genuine, say the same, and one changed digit is enough to refuse them', async () => {
  const r = await w.result(trader.address);
  const key = (await w.call('/v1/verify')).body.keys[0];
  expect(key).toMatchObject({ test: true, algorithm: 'Ed25519' });
  const csv = await w.file(r.id, 'csv');
  const pdf = await w.file(r.id, 'pdf');
  for (const [format, file] of [
    ['csv', csv],
    ['pdf', pdf],
  ] as const) {
    expect(await w.verify(file)).toMatchObject({ genuine: true, code: 'genuine', test: true, keyId: key.keyId });
    expect(createHash('sha256').update(file).digest('hex')).toBe(r.files.find((f) => f.format === format)!.sha256);
    // A bank can check it without us, with the public key alone.
    const cut = file.lastIndexOf(0x0a, file.length - 2) + 1;
    const signature = file.subarray(cut).toString().trim().split(' ').at(-1)!;
    expect(verify(null, file.subarray(0, cut), createPublicKey(key.publicKeyPem), Buffer.from(signature, 'hex'))).toBe(true);

    // Any place, the signature line included.
    for (let i = 0; i < file.length; i += Math.max(1, Math.floor(file.length / 60))) {
      const changed = Buffer.from(file);
      changed[i]! ^= 1;
      expect((await w.verify(changed)).genuine, `${format}, byte ${i}`).toBe(false);
    }
    for (let i = cut; i < file.length; i++) {
      const changed = Buffer.from(file);
      changed[i]! ^= 1;
      expect((await w.verify(changed)).genuine, `${format}, signature byte ${i - cut}`).toBe(false);
    }
    expect((await w.verify(Buffer.concat([file, Buffer.from('\n')]))).genuine).toBe(false);
    expect((await w.verify(file.subarray(0, cut))).code).toBe('no_signature');
    expect(await w.file(r.id, format)).toEqual(file);
  }
  // Two periods of one address are two files, and their names say so.
  const later = await w.result(trader.address, { from: new Date(at(6)).toISOString() });
  const nameOf = async (id: string): Promise<string> =>
    (await fetch(`${w.service.url}/v1/records/${id}/file?format=csv`)).headers.get('content-disposition')!;
  const day = (t: number): string => new Date(t).toISOString().slice(0, 10);
  // In the first hour of a day (UTC) a record still ends at the midnight before.
  const end = (record: { readAt: string }): string => day(endOf(Date.parse(record.readAt)));
  expect(await nameOf(r.id)).toContain(`TEST-traders-record-${trader.address.slice(0, 8)}-${day(at(10))}-to-${end(r)}.csv`);
  expect(await nameOf(later.id)).toContain(`TEST-traders-record-${trader.address.slice(0, 8)}-${day(at(6))}-to-${end(later)}.csv`);
  const text = csv.toString('utf8');
  expect((await w.verify(Buffer.from(text.replace(/0\.03333/, '0.03334')))).code).toBe('changed');
  expect((await w.verify(Buffer.from(text.replaceAll('\n', '\r\n')))).genuine).toBe(false);

  // Nothing went wrong behind it either.
  expect(w.service.log()).not.toContain('"level":50');

  // Read back with nothing but what is printed: each account adds up, in both files, and so do the rows.
  expect(checkPrinted(readCsv(text), r)).toEqual([]);
  expect(checkPrinted(readPdf(pdf), r)).toEqual([]);
  expect([...accountsIn(readPdf(pdf))]).toEqual([...accountsIn(readCsv(text))]);

  const printed = printedOf(pdf);
  const everywhere = [
    trader.address,
    'Time zone',
    'UTC',
    'not tax advice',
    'does not say who owns',
    'Dollar account: USDC',
    'HYPE, in coins',
    'What they were worth is not in this file.',
    // An app without a name is known by its address.
    'vergex',
    NAMELESS,
    // What a row needs to be looked up: every hash whole, and what kind of trade it was.
    trader.fills[0].hash,
    trader.ledger.at(-1).hash,
    '(liquidated)',
  ];
  for (const words of everywhere) {
    expect(text, `csv: ${words}`).toContain(words);
    expect(printed, `pdf: ${words}`).toContain(words);
  }
  expect(printed).toContain('TEST KEY');
  expect(printed).not.toContain('NOT SIGNED');
  // A fee says which coin it is in: 7 basis points of 10 HYPE.
  expect(printed).toContain('0.007 HYPE');
  expect(printed).toContain(createHash('sha256').update(csv).digest('hex'));
  // The table reads as a table: as many cells in each row as in its head.
  const table = text.split('\n').filter((line) => line !== '' && !/^"?#/.test(line));
  expect(table).toHaveLength(r.events + 1);
  expect(new Set(table.map((line) => line.replaceAll(/"[^"]*"/g, '').split(',').length)).size).toBe(1);
});

it('without a fee of ours there is no comparison, and without a key no signed file', async () => {
  await w.service.stop();
  await w.start({
    TRADER_RECORD_OUR_PERP_FEE_BPS: null,
    TRADER_RECORD_OUR_SPOT_FEE_BPS: null,
    TRADER_RECORD_SIGNING_KEY_FILE: null,
    TRADER_RECORD_RECORDS_PER_HOUR: '2',
  });
  const r = await w.result(trader.address);
  expect(r).toMatchObject({ completeness: 'complete', files: [], noFile: { code: 'trader_record.signing_key_unset' } });
  expect(r.comparison).toEqual({
    state: 'refused',
    code: 'trader_record.our_fee_unset',
    says: 'INTAFACED has not set an app fee yet, so this record makes no comparison with it.',
  });
  expect((await w.call(`/v1/records/${r.id}/file?format=csv`)).status).toBe(412);
  expect((await w.askFile(r.id, 'csv', 'unsigned-overview')).bytes.toString()).toContain('NOT SIGNED');

  // The third new one in an hour is refused.
  await w.put(new Trader('f11').account());
  const failed = await w.finished(await w.ask(new Trader('f11').address));
  expect(failed.failure?.code).toBe('trader_record.nothing_found');
  expect(await w.call('/v1/records', { address: trader.address })).toMatchObject({
    status: 429,
    body: { error: { code: 'trader_record.too_many_requests' } },
  });
  expect((await w.call('/v1/records', { address: '0x12' })).status).toBe(400);
  expect((await w.call('/v1/records/not-an-id')).status).toBe(404);
  await w.service.stop();
  await expect(w.start({ TRADER_RECORD_VENUE_URL: 'https://example.com', TRADER_RECORD_WEIGHT_PER_MINUTE: null })).rejects.toThrow(
    'trader_record.venue_not_allowed',
  );
  await expect(w.start({ TRADER_RECORD_OUR_SPOT_FEE_BPS: null })).rejects.toThrow('trader_record.our_fee_incomplete');
  await w.start();
});

/** The service writes up to 18 decimals. */
function num18(text: string): bigint {
  const [, sign, whole = '0', part = ''] = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text)!;
  const value = BigInt(whole + part.padEnd(18, '0'));
  return sign ? -value : value;
}
