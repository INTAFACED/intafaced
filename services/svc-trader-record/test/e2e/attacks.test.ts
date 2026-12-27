import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { CLOSES } from '../support/answers.js';
import { attacks, coinFee } from '../support/attacks.js';
import { busyDay, late } from '../support/last-hours.js';
import { DAY, endOf, Trader } from '../support/trader.js';
import { amountOf, compare } from '../support/truth.js';
import { World } from '../support/world.js';

/** How an early version came to sign wrong files, by number, against the real server. */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

/** Why the last one was not signed. */
let why = '';
async function signs(address: string, from?: number): Promise<boolean> {
  const id = await w.ask(address, from === undefined ? {} : { from: new Date(from).toISOString() });
  const record = await w.finished(id);
  expect(record.failure, w.service.log().slice(-2_000)).toBeNull();
  const open = record.result!.checks.filter((c) => c.outcome !== 'passed').map((c) => `${c.name}: ${c.says}`);
  why = open.join(' | ');
  const { status, bytes } = await w.askFile(id, 'csv');
  return status === 200 && (await w.verify(bytes)).genuine;
}

describe('a mistake in what the venue answers', () => {
  it.each(attacks().map((a) => [a.name, a] as const))('%s', async (_, { accounts, honest, address, from }) => {
    for (const account of [...accounts, ...honest]) await w.put(account);
    expect(await signs(address)).toBe(false);
    if (from !== undefined) expect(await signs(address, from)).toBe(false);
    for (const { address: right } of honest) {
      const isSigned = await signs(right);
      expect(isSigned, why).toBe(true);
    }
  });
});

/** The same for what moved in the last hours. */
describe('money that moved a moment ago', () => {
  it.each(late('e7').map((c) => [c.name, c] as const))('%s, all missing from the list: not signed', async (_, { account }) => {
    await w.put(account);
    expect(await signs(account.address)).toBe(false);
  });

  it('a record says where it ends, and every row and sum of it ends there', async () => {
    const trader = busyDay('e75');
    await w.put(trader.account());
    const r = await w.result(trader.address);
    expect(r.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
    expect(compare({ result: r, rows: await w.events(r.id) }, trader, CLOSES)).toEqual({ wrong: [], stated: [] });
    const says = 'The record ends at the last midnight (UTC) that was at least an hour past when it was read';
    expect(r.to).toBe(new Date(endOf(trader.now)).toISOString());
    expect((await w.file(r.id, 'csv')).toString()).toContain(says);
    // What is not signed ends at the same moment.
    const unsigned = busyDay('e76').strange(trader.now - 1_000, '1');
    await w.put(unsigned.account());
    const overview = await w.result(unsigned.address);
    expect(overview).toMatchObject({ signable: false, to: r.to });
    expect([amountOf(overview, 'USDC', 'paid_in'), amountOf(overview, 'USDC', 'paid_out')]).toEqual(['20000', '0']);
    expect((await w.events(overview.id)).filter((e) => e.time >= r.to)).toEqual([]);
    expect((await w.askFile(overview.id, 'csv', 'unsigned-overview')).bytes.toString()).toContain(says);
  });

  it('an address that is newer than the end of a record gets none yet, and is told when', async () => {
    const { now } = busyDay('e77');
    const trader = new Trader('e78', now).deposit(now - 3_600_000, '1000');
    await w.put(trader.account());
    const record = await w.finished(await w.ask(trader.address));
    expect(record).toMatchObject({ state: 'failed', failure: { code: 'trader_record.too_new' } });
  });
});

describe('the venue tells the truth', () => {
  it('5: a call that is refused follows nobody', async () => {
    await w.service.kill();
    await w.sql`UPDATE records SET follows = false`;
    await w.start({ TRADER_RECORD_RECORDS_PER_HOUR: '1', TRADER_RECORD_MAX_FOLLOWED: '2' });
    try {
      const people = [1, 2, 3].map((n) => new Trader(`d5${n}`).deposit(at(5, 1), '1000'));
      for (const person of people) await w.put(person.account());
      const [one, two, three] = people.map((p) => p.address);
      expect((await w.call('/v1/records', { address: one })).status).toBe(200);
      for (const address of [two, three]) expect((await w.call('/v1/records', { address, follow: true })).status).toBe(429);
      expect(await w.sql`SELECT address FROM records WHERE follows`).toHaveLength(0);
      expect(await w.sql`SELECT 1 FROM accounts WHERE address = ${two!} OR address = ${three!}`).toHaveLength(0);
    } finally {
      // The tests after this one need a server that takes more than one call.
      await w.service.kill();
      await w.sql`UPDATE records SET follows = false`;
      await w.start();
    }
  });

  it('6: a fee taken in the coin that was bought is counted once', async () => {
    const trader = coinFee('d6');
    await w.put(trader.account());
    const r = await w.result(trader.address);
    expect(r.signable, r.says).toBe(true);
    expect(compare({ result: r, rows: await w.events(r.id) }, trader, CLOSES)).toEqual({ wrong: [], stated: [] });
    // Taken in the coin it is counted in the coin, and no dollar is in it.
    expect(['bought', 'coin_venue_fees'].map((line) => amountOf(r, 'HYPE', line))).toEqual(['10', '-0.007']);
    expect(amountOf(r, 'USDC', 'paid_for_coins')).toBe('-200');
  });

  it("7: a start that has not come yet by the venue's clock is refused, not passed over", async () => {
    const end = endOf(Date.now());
    const trader = new Trader('d7', end - 60_000).deposit(at(10, 1), '5000');
    await w.put(trader.account());
    // Refused at once, and nothing is begun.
    const early = await w.call('/v1/records', { address: trader.address, from: new Date(today + DAY).toISOString() });
    expect(early).toMatchObject({ status: 400, body: { error: { code: 'trader_record.from_in_future' } } });
    expect(await w.sql`SELECT 1 FROM records WHERE address = ${trader.address}`).toHaveLength(0);
    // By one of its servers this day is in the record already, and by all that know the account it isn't yet.
    const id = await w.ask(trader.address, { from: new Date(end - DAY).toISOString() });
    const record = await w.finished(id);
    expect(record).toMatchObject({ state: 'failed', failure: { code: 'trader_record.from_in_future' } });
    expect((await w.askFile(id, 'csv')).status).toBe(409);
  });

  it('8: the page says who gets a signed file, and the overview names the coin of each amount', async () => {
    // The browser draws the page, so its words stand in its program.
    const page = await (await fetch(`${w.service.url}/page.js`)).text();
    expect(page.replaceAll(/\s+/g, ' ')).toContain('when we find no gap and no contradiction');
    expect(page).toContain('Many addresses get none');
    const trader = new Trader('d8').deposit(at(10, 1), '5000').receive(at(9, 1), 'HYPE', '10', '200').strange(at(3), '1');
    await w.put(trader.account());
    const r = await w.result(trader.address);
    const { bytes } = await w.askFile(r.id, 'pdf', 'unsigned-overview');
    const printed = [...bytes.toString('latin1').matchAll(/\/Length (\d+) [^\n]*\nstream\n/g)]
      .map((m) => inflateSync(bytes.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1'))
      .join('\n');
    expect(printed).toContain('10 HYPE');
    expect(printed).toContain('5000 USDC');
  });
});
