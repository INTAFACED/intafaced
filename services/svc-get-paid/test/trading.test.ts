import * as call from '@intafaced/get-paid-contract';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { centsOf, EXAMPLE_TRADING } from '../src/trading.js';
import { signWith } from './practice-town/people.js';
import { EXAMPLE, Records } from './support/records.js';
import { until, World, type Human } from './support/world.js';

let w: World;
let records: Records;
beforeAll(async () => {
  [w, records] = await Promise.all([World.create(), Records.start()]);
  Object.assign(w.env, { GET_PAID_RECORD_URL: records.url });
  await w.start();
});
afterAll(async () => {
  await w.stop();
  records.stop();
});
beforeEach(() => {
  records.refuses = null;
});

const trader = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
const low = ({ address }: PrivateKeyAccount): string => address.toLowerCase();
async function word(leader: string, wallet: PrivateKeyAccount, { by = wallet, at = Math.floor(Date.now() / 1000) } = {}) {
  const { chainId, token } = w.app.network.at;
  const data = call.tradingData({ wallet: wallet.address, leader, at, network: { chainId, token, name: '', coin: '' } });
  return { wallet: wallet.address, at, signature: await signWith(by, data) };
}
const show = async (who: Human, wallet: PrivateKeyAccount) => w.ok(who, call.TRADING_SHOW, { body: await word(who.handle, wallet) });
const mine = async (who: Human): Promise<call.MyTrading | null> => (await w.ok(who, call.MORNING_READ)).trading;
const seen = async (code: string): Promise<call.Trading | null> => (await w.ok(null, call.PAGE_READ, { params: { code } })).leader.trading;
const shown = (who: Human) => until('it to be shown', () => mine(who), { good: (t) => t?.state === 'shown' });
/** As if the week were over. */
const again = (who: Human) => w.app.sql`UPDATE trading SET look_at = now() WHERE user_id = ${who.id}`;

it('a leader signs with the wallet they trade with, and its whole result stands on their page, a loss as a loss', async () => {
  const [maya, wallet] = [await w.person('maya'), trader()];
  const offer = await w.offer(maya);
  expect([await mine(maya), await seen(offer.code)]).toEqual([
    { state: 'none', leader: 'maya', address: null, says: null, minutesLeft: null, shown: null },
    null,
  ]);
  expect(await show(maya, wallet)).toMatchObject({ state: 'reading', address: low(wallet), shown: null });
  // Nothing of it is on the page while it is being read.
  await until('it to be asked', () => records.asked.length, { good: (n) => n > 0 });
  expect(await seen(offer.code)).toBeNull();
  // From the first day on, whatever they would like better.
  expect(records.asked.map(({ body }) => JSON.parse(body))).toEqual([{ address: low(wallet) }]);
  records.says.set(low(wallet), records.result('-1204.119999'));
  const { shown: is } = (await shown(maya)) ?? {};
  expect(is).toMatchObject({ address: low(wallet), made: '-1204.11', whole: true, madeUp: false });
  expect(is?.record).toBe([...records.there].find(([, r]) => r.address === low(wallet))?.[0]);
  expect(await seen(offer.code)).toEqual(is);
  // Whoever pays a bill isn't choosing anybody.
  const bill = await w.offer(maya, {
    kind: 'invoice',
    to: 'Acme',
    lines: [{ words: 'One hour', count: 1, each: '50' }],
    dueAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  expect(await seen(bill.code)).toBeNull();
});

it('nobody shows somebody else’s trading: not without that wallet, not with a word given to another, not with an old one', async () => {
  const [eve, wallet] = [await w.person('eve'), trader()];
  const no = async (body: unknown) => w.no(eve, call.TRADING_SHOW, { body });
  expect(await no(await word('eve', wallet, { by: eve.wallet }))).toBe('400 get_paid.signature_wrong');
  expect(await no(await word('maya', wallet))).toBe('400 get_paid.signature_wrong');
  const at = Math.floor(Date.now() / 1000);
  expect(await no(await word('eve', wallet, { at: at - 700 }))).toBe('409 get_paid.over');
  expect(await no({ ...(await word('eve', wallet)), at: at - 60 })).toBe('400 get_paid.signature_wrong');
  expect(await mine(eve)).toMatchObject({ state: 'none' });
});

it('it stands with one leader at a time, and taking it off deletes what was read', async () => {
  const [ana, ben, wallet] = [await w.person('ana'), await w.person('ben'), trader()];
  records.says.set(low(wallet), records.result('10'));
  const [a, b] = [await w.offer(ana), await w.offer(ben)];
  await show(ana, wallet);
  await shown(ana);
  await show(ben, wallet);
  await shown(ben);
  expect([await seen(a.code), (await mine(ana))?.state, (await seen(b.code))?.made]).toEqual([null, 'none', '10']);
  await w.ok(ben, call.TRADING_HIDE, { body: {} });
  expect([await seen(b.code), (await mine(ben))?.state]).toEqual([null, 'none']);
  await until('both to be deleted there', () => [...records.there.values()].filter((r) => r.address === low(wallet)).length, {
    good: (n) => n === 0,
  });
});

it('it is read again after a week, and what is too old or can’t be checked any more is on no page', async () => {
  const [cleo, wallet] = [await w.person('cleo'), trader()];
  const offer = await w.offer(cleo);
  records.says.set(low(wallet), records.result('500.5'));
  await show(cleo, wallet);
  await shown(cleo);
  records.says.set(low(wallet), records.result('-20'));
  await again(cleo);
  await until('the new one', () => seen(offer.code), { good: (t) => t?.made === '-20' });
  await until('the old one to be deleted', () => [...records.there.values()].filter((r) => r.address === low(wallet)).length, {
    good: (n) => n === 1,
  });
  // The next one can't be confirmed. The last good one stays for the days it is still true for, and not longer.
  records.says.set(
    low(wallet),
    records.result('9999', { signable: false, completeness: 'no_match', says: 'NOT SIGNED. Something is missing.' }),
  );
  await again(cleo);
  await until('it to say why', () => mine(cleo), { good: (t) => t?.says === 'Something is missing.' });
  expect((await seen(offer.code))?.made).toBe('-20');
  const old = new Date(Date.now() - 15 * 86_400_000).toISOString();
  await w.app.sql`UPDATE trading SET shown = jsonb_set(shown, '{to}', to_jsonb(${old}::text)) WHERE user_id = ${cleo.id}`;
  expect([await seen(offer.code), await mine(cleo)]).toMatchObject([null, { state: 'failed', says: 'Something is missing.', shown: null }]);
});

it('a wallet that never traded shows nothing and says so', async () => {
  const [dan, wallet] = [await w.person('dan'), trader()];
  const says = 'The exchange knows nothing about this address.';
  records.says.set(low(wallet), { state: 'failed', failure: { code: 'trader_record.nothing_found', says } });
  await show(dan, wallet);
  expect(await until('it to say so', () => mine(dan), { good: (t) => t?.state === 'failed' })).toMatchObject({ says, shown: null });
});

it('a lost answer, a full service and one that takes it off in the middle leave one record and none behind', async () => {
  const [finn, wallet] = [await w.person('finn'), trader()];
  const of = () => [...records.there.values()].filter((r) => r.address === low(wallet)).length;
  records.loses = true;
  await show(finn, wallet);
  await until('the question to be heard', () => of(), { good: (n) => n === 1 });
  await until('it to wait', () => w.app.sql`SELECT 1 FROM trading WHERE user_id = ${finn.id} AND look_at > now()`, {
    good: (r) => r.length === 1,
  });
  await again(finn);
  await until('its answer', () => w.app.sql`SELECT 1 FROM trading WHERE user_id = ${finn.id} AND asked_id IS NOT NULL`, {
    good: (r) => r.length === 1,
  });
  expect(of()).toBe(1);
  await w.ok(finn, call.TRADING_HIDE, { body: {} });
  await until('nothing to be left', () => of(), { good: (n) => n === 0 });

  records.refuses = 429;
  await show(finn, wallet);
  await until('it to wait', () => w.app.sql`SELECT 1 FROM trading WHERE user_id = ${finn.id} AND look_at > now()`, {
    good: (r) => r.length === 1,
  });
  expect(await mine(finn)).toMatchObject({ state: 'reading', says: 'We can’t read the exchange right now. We keep trying.' });
  records.refuses = null;
  records.says.set(low(wallet), records.result('0.009'));
  await again(finn);
  expect((await shown(finn))?.shown?.made).toBe('0');
});

it('the made-up leader shows the example of the record’s own page, and says that it is made up', () => {
  expect(EXAMPLE_TRADING).toEqual({
    address: EXAMPLE.address,
    from: EXAMPLE.result.from,
    to: EXAMPLE.result.to,
    whole: EXAMPLE.result.completeness === 'complete',
    made: centsOf(EXAMPLE.result.totals.perps.together),
    record: 'example',
    madeUp: true,
  });
});

it('cents are cut and never rounded up', () => {
  expect(['1.239', '-1.239', '5', '-0.004', '0', '-12345678901234567890.999'].map(centsOf)).toEqual([
    '1.23',
    '-1.23',
    '5',
    '0',
    '0',
    '-12345678901234567890.99',
  ]);
});
