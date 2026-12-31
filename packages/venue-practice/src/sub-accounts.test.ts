import { mul } from '@intafaced/ledger-client/money';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { subAccountTransferAssetOf, type UserVenueAccount, type VenueIntent, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { freshFiles } from './fresh-file.testkit.js';
import {
  a,
  BTC,
  market,
  money,
  order,
  person,
  positionOf,
  send,
  signed,
  world as worldIn,
  type Person,
  type World,
} from './practice.testkit.js';

const freshFile = freshFiles();
const world = () => {
  const w = worldIn({ path: freshFile() });
  w.live('BTC', { bid: '60000', ask: '60010' });
  return w;
};

let nth = 0;
const next = () => `test:beside:${++nth}`;
const beside = (who: Person, subAccount: string): Person => ({ ...who, account: { ...who.account, subAccount } });
const refOf = (outcome: VenueSubmitOutcome): string => {
  if (!outcome.definite || !outcome.accepted) throw new Error(`refused: ${JSON.stringify(outcome)}`);
  return outcome.venueRef!;
};
const open = async (w: World, who: Person, name = 'run one'): Promise<Person> =>
  beside(who, refOf(await send(w, who, { kind: 'create_sub_account', name, subAccountKey: next() })));
const move = (sub: Person, amount: string, direction: 'into_sub_account' | 'out_of_sub_account' = 'into_sub_account'): VenueIntent => ({
  kind: 'sub_account_transfer',
  subAccount: sub.account.subAccount!,
  direction,
  asset: subAccountTransferAssetOf({}, 'USDC'),
  amount: a(amount),
  moveKey: next(),
});
const refusedWith = (code: string) => ({ definite: true, accepted: false, refusal: { code } });
const madeOn = async (w: World, account: UserVenueAccount) => {
  const { pnl } = (await w.venue.accountHistory(account, 'all')).value;
  return pnl.known ? pnl.value.at(-1)?.value : null;
};

// Catches: play money that is made or lost on its way between two accounts of one person, a move that counts as a profit, and books that no
// longer add up after a restart (loading proves every account against its entries).
it('moves dollars to a new account and back, and both add up to what the person began with', async () => {
  const w = world();
  const who = person('mover');
  expect(await money(w, who)).toBe('10000');
  const sub = await open(w, who);
  expect(await money(w, sub)).toBe('0');
  refOf(await send(w, who, move(sub, '1234.567891')));
  expect([await money(w, who), await money(w, sub)]).toEqual(['8765.432109', '1234.567891']);
  const back = await send(w, who, move(sub, '0.567891', 'out_of_sub_account'));
  w.restart();
  w.live('BTC', { bid: '60000', ask: '60010' });
  expect([await money(w, who), await money(w, sub)]).toEqual(['8766', '1234']);
  expect((await w.venue.subAccounts(who.account)).value).toEqual([{ subAccount: sub.account.subAccount, name: 'run one' }]);
  expect((await w.venue.transfer(who.account, refOf(back))).value).toMatchObject({
    direction: 'out_of_sub_account',
    amount: a('0.567891'),
    subAccount: sub.account.subAccount,
  });
  expect((await w.venue.ownMoves(sub.account)).value.map((m) => [m.direction, m.amount])).toEqual([
    ['in', a('1234.567891')],
    ['out', a('0.567891')],
  ]);
  for (const { account } of [who, sub]) expect(await madeOn(w, account)).toBe(a('0'));
});

// Catches: a second use of one signed move, more than there is, and dollars that a position needs.
it('moves nothing twice and nothing that is not free', async () => {
  const w = world();
  const who = person('twice');
  const sub = await open(w, who);
  expect(await send(w, who, move(sub, '10000.000001'))).toMatchObject(refusedWith('insufficient_balance'));
  expect(await send(w, who, move(sub, '1', 'out_of_sub_account'))).toMatchObject(refusedWith('insufficient_balance'));
  const once = await signed(w, who, move(sub, '1000'));
  refOf(await w.venue.submit(once.prepared, once.signature));
  expect(await w.venue.submit(once.prepared, once.signature)).toEqual({ definite: false, reason: 'already_submitted' });
  expect([await money(w, who), await money(w, sub)]).toEqual(['9000', '1000']);
  refOf(await send(w, sub, { kind: 'update_leverage', symbol: BTC, leverageBps: 20_000, marginMode: 'cross' }));
  refOf(await send(w, sub, market('buy', { amount: '0.03', price: '61000' })));
  expect(await send(w, who, move(sub, '200', 'out_of_sub_account'))).toMatchObject(refusedWith('insufficient_balance'));
  refOf(await send(w, who, move(sub, '50', 'out_of_sub_account')));
});

// Catches: dollars that move twice because the answer to the first signature was lost and the same wish was signed again.
it('does one wish once, however often it is signed', async () => {
  const w = world();
  const who = person('again');
  const sub = await open(w, who);
  const wish = move(sub, '1000');
  const first = refOf(await send(w, who, wish));
  const second = await signed(w, who, wish);
  expect(refOf(await w.venue.submit(second.prepared, second.signature))).toBe(first);
  expect([await money(w, who), await money(w, sub)]).toEqual(['9000', '1000']);
  expect((await w.venue.transfer(who.account, second.prepared.nonce)).value).toMatchObject({ nonce: first, amount: a('1000') });
  expect(await send(w, who, { ...wish, amount: a('5') } as VenueIntent)).toMatchObject(refusedWith('venue_rejected'));
  expect([await money(w, who), await money(w, sub)]).toEqual(['9000', '1000']);
});

// Catches: two writes where there has to be one. The second half of this move can't be written, so the first must not stay either.
it('takes nothing from the one when the other can not be written', async () => {
  const w = world();
  const who = person('half');
  const sub = await open(w, who);
  const { prepared, signature } = await signed(w, who, move(sub, '1000'));
  const between = (sql: string) => {
    w.restart(() => {
      const file = new DatabaseSync(w.path);
      file.exec(sql);
      file.close();
    });
    w.live('BTC', { bid: '60000', ask: '60010' });
  };
  between(
    `INSERT INTO own_moves (account, id, asked, at, body) SELECT account, 'own-move:${prepared.nonce}', 'x', 0, '{}' FROM sub_accounts`,
  );
  await expect(w.venue.submit(prepared, signature)).rejects.toThrow('UNIQUE');
  expect([await money(w, who), await money(w, sub)]).toEqual(['10000', '0']);
  between('DELETE FROM own_moves');
  expect([await money(w, who), await money(w, sub)]).toEqual(['10000', '0']);
  refOf(await w.venue.submit(prepared, signature));
  expect([await money(w, who), await money(w, sub)]).toEqual(['9000', '1000']);
});

// Catches: one account's order on the other, an agent of one that trades the other, and an agent that moves money.
it('keeps orders, positions and trading keys of the two accounts apart', async () => {
  const w = world();
  const [who, agent] = [person('apart'), person('apart agent')];
  const sub = await open(w, who);
  refOf(await send(w, who, move(sub, '1000')));
  refOf(await send(w, sub, { kind: 'approve_agent', agentAddress: agent.wallet.address, agentName: 'run', validUntil: null }));
  refOf(await send(w, sub, market('buy', { amount: '0.01', price: '61000' }), { signer: agent }));
  expect(await positionOf(w, sub)).toMatchObject({ size: a('0.01') });
  expect(await positionOf(w, who)).toBeNull();
  await expect(send(w, who, order('buy', { amount: '0.01', price: '50000' }), { signer: agent })).rejects.toMatchObject({
    refusal: { code: 'signer_not_authorised' },
  });
  await expect(send(w, who, move(sub, '1', 'out_of_sub_account'), { signer: agent })).rejects.toMatchObject({
    refusal: { code: 'agent_not_permitted' },
  });
});

// Catches: a person who reads, funds or trades somebody else's account by naming it, or gets the money of a first day for it.
it('is there for its owner alone', async () => {
  const w = world();
  const [who, other] = [person('owner'), person('stranger')];
  const sub = await open(w, who);
  const theirs = beside(other, sub.account.subAccount!);
  await expect(w.venue.balances(theirs.account)).rejects.toMatchObject({ refusal: { code: 'unknown_sub_account' } });
  await expect(send(w, other, move(theirs, '1'))).rejects.toMatchObject({ refusal: { code: 'unknown_sub_account' } });
  await expect(send(w, theirs, market('buy', { amount: '0.01', price: '61000' }))).rejects.toMatchObject({
    refusal: { code: 'unknown_sub_account' },
  });
  await expect(w.venue.addToRun(sub.account, { turn: '1-0', nth: 0, amount: a('100') })).rejects.toMatchObject({
    refusal: { code: 'not_offered' },
  });
  expect(await money(w, sub)).toBe('0');
});

// Catches: a fresh start that leaves a strategy trading where nobody can see or stop it, and one that loses the dollars beside it.
it('stays with the account it was opened from', async () => {
  const w = world();
  const who = person('fresh');
  const sub = await open(w, who);
  refOf(await send(w, who, move(sub, '1000')));
  refOf(await send(w, sub, market('buy', { amount: '0.01', price: '61000' })));
  const { turn, holds } = (await w.venue.practiceRuns(who.account)).value;
  expect(holds).toBe('still_open');
  expect((await w.venue.startRun(who.account, { turn, start: a('10000') })).value.refused).toBe('still_open');
  refOf(await send(w, sub, market('sell', { amount: '0.01', price: '59000', reduceOnly: true })));
  const left = await money(w, sub);
  const fresh = (await w.venue.startRun(who.account, { turn, start: a('10000') })).value;
  expect(fresh.refused).toBeNull();
  expect(await money(w, who)).toBe('10000');
  expect((await w.venue.subAccounts(who.account)).value).toEqual([]);
  await expect(w.venue.balances(sub.account)).rejects.toMatchObject({ refusal: { code: 'unknown_sub_account' } });
  await w.venue.bringRunBack(who.account, { turn: fresh.turn, run: fresh.kept[0]!.run });
  expect([await money(w, who), await money(w, sub)]).toEqual(['9000', left]);
});

it('keeps one trading result through strategy losses, a fresh run, a restart and a switch back', async () => {
  const w = world();
  const who = person('earned');
  const other = person('other-winner');
  const sub = await open(w, who);
  const net = async () =>
    (await w.venue.practiceEarnings(who.account, { since: new Date(0), until: new Date(++w.now), asset: 'USDC' })).value;
  refOf(await send(w, who, move(sub, '4000')));
  expect(await net()).toBe(a('0'));
  refOf(await send(w, sub, market('buy', { amount: '0.1', price: '61000' })));
  w.live('BTC', { bid: '51000', ask: '51010' });
  refOf(await send(w, sub, market('sell', { amount: '0.1', price: '50000', reduceOnly: true })));
  const lost = a(await money(w, sub)) - a('4000');
  expect(lost).toBeLessThan(a('-900'));
  expect(await net()).toBe(lost);
  const { turn } = (await w.venue.practiceRuns(who.account)).value;
  const fresh = (await w.venue.startRun(who.account, { turn, start: a('10000') })).value;
  expect(fresh.refused).toBeNull();
  for (const p of [who, other]) refOf(await send(w, p, market('buy', { amount: '0.1', price: '52000' })));
  w.live('BTC', { bid: '53000', ask: '53010' });
  for (const p of [who, other]) refOf(await send(w, p, market('sell', { amount: '0.1', price: '52000', reduceOnly: true })));
  const won = a(await money(w, who)) - a('10000');
  expect(won).toBeGreaterThan(a('190'));
  expect(await net()).toBe(lost + won);
  w.restart();
  await w.venue.bringRunBack(who.account, { turn: fresh.turn, run: fresh.kept[0]!.run });
  expect(await net()).toBe(lost + won);
});

async function earned(w: World, who: Person) {
  return (await w.venue.practiceEarnings(who.account, { since: new Date(0), until: new Date(++w.now), asset: 'USDC' })).value;
}

it('subtracts a loss beside the main account even when only the main account has a winning trade', async () => {
  const w = world();
  const who = person('beside-loss');
  const sub = await open(w, who);
  refOf(await send(w, who, move(sub, '4000')));
  refOf(await send(w, sub, market('buy', { amount: '0.1', price: '61000' })));
  w.live('BTC', { bid: '51000', ask: '51010' });
  refOf(await send(w, sub, market('sell', { amount: '0.1', price: '50000', reduceOnly: true })));
  refOf(await send(w, who, market('buy', { amount: '0.1', price: '52000' })));
  w.live('BTC', { bid: '53000', ask: '53010' });
  refOf(await send(w, who, market('sell', { amount: '0.1', price: '52000', reduceOnly: true })));
  const total = a(await money(w, who)) + a(await money(w, sub)) - a('10000');
  expect(total).toBeLessThan(a('-700'));
  expect(await earned(w, who)).toBe(total);
});

it('remembers a closed loss on a previous main account after starting anew', async () => {
  const w = world();
  const who = person('earlier-loss');
  refOf(await send(w, who, market('buy', { amount: '0.1', price: '61000' })));
  w.live('BTC', { bid: '55000', ask: '55010' });
  refOf(await send(w, who, market('sell', { amount: '0.1', price: '54000', reduceOnly: true })));
  const lost = a(await money(w, who)) - a('10000');
  expect(lost).toBeLessThan(a('-500'));
  const { turn } = (await w.venue.practiceRuns(who.account)).value;
  expect((await w.venue.startRun(who.account, { turn, start: a('10000') })).value.refused).toBeNull();
  expect(await earned(w, who)).toBe(lost);
});

it('counts the charge on a coin bought outright in dollars', async () => {
  const w = world();
  const who = person('coin-payment');
  refOf(await send(w, who, market('buy', { amount: '0.1', price: '61000', symbol: 'BTC-USDC' })));
  const [fill] = (await w.venue.fills(who.account, new Date(0))).value;
  expect(fill?.feeAsset).toBe('BTC');
  expect(fill!.venueFee).toBeGreaterThan(a('0'));
  expect(await earned(w, who)).toBe(-mul(fill!.venueFee, fill!.price));
});
