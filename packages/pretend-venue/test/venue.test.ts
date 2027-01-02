/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import { signL1Action, signUserSignedAction } from '@nktkas/hyperliquid/signing';
import { throughout } from '@intafaced/feature-test-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { WebSocket } from 'ws';
import { CALM, MIXES, ORDINARY, PretendVenue, RARE, type Aim, type Mix, type MixName } from '../src/index.js';

type Dict = Record<string, any>;
// Throwaway keys, made for these tests.
const OWNER = privateKeyToAccount(`0x${'11'.repeat(32)}`);
const AGENT = privateKeyToAccount(`0x${'22'.repeat(32)}`);
const BUILDER = `0x${'b'.repeat(40)}`;
const SHARER = `0x${'c'.repeat(40)}`;
const owner = OWNER.address.toLowerCase();
const START = Date.UTC(2026, 11, 1);

let venue: PretendVenue;
afterEach(() => venue.close());
async function open(mix: MixName | Mix = 'calm', options: Dict = { startAt: START }): Promise<void> {
  venue = new PretendVenue({ mix, ...options });
  await venue.listen();
  venue.deposit(owner, '10000');
  if (options.startAt) venue.world.advance(10_000);
}
const post = async (path: string, body: unknown): Promise<Response> =>
  fetch(`${venue.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ask = async (type: string, more: Dict = {}): Promise<any> => (await post('/info', { type, user: owner, ...more })).json();

let nonces = 0;
const nonce = (): number => venue.world.now() + (nonces += 1);
async function signed(action: Dict, options: { wallet?: typeof OWNER; expiresAfter?: number; nonce?: number } = {}): Promise<Dict> {
  const { wallet = OWNER, expiresAfter, nonce: n = nonce() } = options;
  const signature = await signL1Action({
    wallet,
    action,
    nonce: n,
    isTestnet: true,
    ...(expiresAfter === undefined ? {} : { expiresAfter }),
  });
  return { action, nonce: n, signature, ...(expiresAfter === undefined ? {} : { expiresAfter }) };
}
const order = (more: Dict = {}, action: Dict = {}): Dict => ({
  type: 'order',
  orders: [{ a: 0, b: true, p: '51000', s: '0.01', r: false, t: { limit: { tif: 'Ioc' } }, ...more }],
  grouping: 'na',
  ...action,
});
const give = async (body: Dict): Promise<any> => (await post('/exchange', body)).json();
const send = async (action: Dict, options = {}): Promise<any> => (await post('/exchange', await signed(action, options))).json();
const position = (): string => venue.truth(owner).positions.BTC?.size ?? '0.0';
async function byOwner(
  type: string,
  primaryType: string,
  fields: Dict,
  types: { name: string; type: string }[],
  time = 'nonce',
): Promise<any> {
  const n = nonce();
  const action = { type, signatureChainId: '0x66eee' as const, hyperliquidChain: 'Testnet', ...fields, [time]: n };
  const all = {
    [`HyperliquidTransaction:${primaryType}`]: [{ name: 'hyperliquidChain', type: 'string' }, ...types, { name: time, type: 'uint64' }],
  };
  const signature = await signUserSignedAction({ wallet: OWNER, action, types: all } as never);
  return (await post('/exchange', { action, nonce: n, signature })).json();
}

describe('signed actions', () => {
  it('takes an order signed as the app signs it, and refuses one that was changed on the way', async () => {
    await open();
    const cloid = `0x${'1'.padStart(32, '0')}`;
    expect((await send(order({ c: cloid }))).response.data.statuses[0].filled).toMatchObject({ totalSz: '0.01', cloid });
    expect(position()).toBe('0.01');
    const body = await signed(order());
    body.action.orders[0].s = '0.02';
    expect(await (await post('/exchange', body)).json()).toMatchObject({
      status: 'err',
      response: expect.stringContaining('does not exist'),
    });
    expect(position()).toBe('0.01');
  });

  it('does the same bytes once, and nothing that came too late', async () => {
    await open();
    const body = await signed(order(), { expiresAfter: venue.world.now() + 5_000 });
    expect((await give(body)).status).toBe('ok');
    expect((await give(body)).response).toContain('duplicate nonce');
    const late = await signed(order(), { expiresAfter: venue.world.now() + 1_000 });
    venue.world.advance(2_000);
    expect((await give(late)).response).toBe('Action expired.');
    expect((await send(order(), { nonce: START - 3 * 86_400_000 })).response).toContain('too far');
    expect(position()).toBe('0.01');
  });

  it('an API wallet trades once it is approved, and not after another took its name', async () => {
    await open();
    const approve = (agentAddress: string) =>
      byOwner('approveAgent', 'ApproveAgent', { agentAddress, agentName: 'bot' }, [
        { name: 'agentAddress', type: 'address' },
        { name: 'agentName', type: 'string' },
      ]);
    expect((await send(order(), { wallet: AGENT })).response).toContain('does not exist');
    expect(await approve(AGENT.address)).toEqual({ status: 'ok', response: { type: 'default' } });
    expect((await send(order(), { wallet: AGENT })).status).toBe('ok');
    expect(await ask('extraAgents')).toMatchObject([{ name: 'bot', address: AGENT.address.toLowerCase() }]);
    await approve(BUILDER);
    expect((await send(order(), { wallet: AGENT })).response).toContain('does not exist');
    expect(position()).toBe('0.01');
  });

  it('a builder fee needs an approval, is split, and pays everybody', async () => {
    await open();
    venue.deposit(BUILDER, '200');
    venue.deposit(SHARER, '1');
    const builder = { b: BUILDER, f: 50, s: [{ b: SHARER, s: 40_000 }] };
    expect((await send(order({}, { builder }))).response.data.statuses[0].error).toContain('not been approved');
    await byOwner('approveBuilderFee', 'ApproveBuilderFee', { maxFeeRate: '0.05%', builder: BUILDER }, [
      { name: 'maxFeeRate', type: 'string' },
      { name: 'builder', type: 'address' },
    ]);
    expect(await ask('maxBuilderFee', { builder: BUILDER })).toBe(50);
    expect((await send(order({}, { builder }))).response.data.statuses[0].filled).toBeDefined();
    const [fill] = (await ask('userFills')) as [Dict];
    // 0.05% of $500, a little more for the price: cut to six digits, 40% of it to the other.
    const [paid, shared] = [Number(venue.truth(BUILDER).rewards), Number(venue.truth(SHARER).rewards)];
    expect(paid + shared).toBeCloseTo(Number(fill.builderFee), 8);
    expect(shared / Number(fill.builderFee)).toBeCloseTo(0.4, 5);
  });

  it('money sent to somebody else leaves one account and reaches the other; a new account costs one dollar of it, once', async () => {
    await open();
    const send = (amount: string) =>
      byOwner(
        'usdSend',
        'UsdSend',
        { destination: SHARER, amount },
        [
          { name: 'destination', type: 'string' },
          { name: 'amount', type: 'string' },
        ],
        'time',
      );
    expect((await send('0.5')).status).toBe('err');
    // As on the test network on 24 December 2026: 101 left, 100 arrived, and the row says 101.0 with a fee of 1.0.
    expect((await send('101')).status).toBe('ok');
    expect([venue.truth(owner).cash, venue.truth(SHARER).cash]).toEqual(['9899.0', '100.0']);
    expect((await send('1')).status).toBe('ok');
    expect([venue.truth(owner).cash, venue.truth(SHARER).cash]).toEqual(['9898.0', '101.0']);
    const rows = [
      { type: 'internalTransfer', usdc: '101.0', user: owner, destination: SHARER, fee: '1.0' },
      { type: 'internalTransfer', usdc: '1.0', user: owner, destination: SHARER, fee: '0.0' },
    ];
    const listed = (await ask('userNonFundingLedgerUpdates', { startTime: 0 })) as Dict[];
    expect(listed.slice(-2).map((r) => r.delta)).toEqual(rows);
    const theirs = (await ask('userNonFundingLedgerUpdates', { startTime: 0, user: SHARER })) as Dict[];
    expect(theirs.map((r) => r.delta)).toEqual(rows);
    expect(theirs.map((r) => r.hash)).toEqual(listed.slice(-2).map((r) => r.hash));
  });

  it('what it cannot read is 422, as at the real one', async () => {
    await open();
    for (const action of [{ type: 'launch' }, order({ x: 1 }), { ...order(), extra: true }])
      expect((await post('/exchange', await signed(action))).status).toBe(422);
    expect((await post('/info', { type: 'nothing' })).status).toBe(422);
    expect((await fetch(`${venue.url}/info`, { method: 'POST', body: '{' })).status).toBe(422);
  });
});

describe('several servers', () => {
  it('one that is behind tells an old story that fits together', async () => {
    await open();
    await send(order());
    venue.world.advance(5_000);
    venue.aim({ behindMs: 6_000, times: 2 });
    expect((await ask('clearinghouseState')).assetPositions).toEqual([]);
    expect(await ask('userFills')).toEqual([]);
    expect((await ask('clearinghouseState')).assetPositions).toHaveLength(1);
  });

  it('one that stands still says the same until it catches up', async () => {
    await open();
    venue.setMix({ ...CALM, servers: [{ share: 1, standsMs: 60_000 }] });
    const before = venue.world.now();
    venue.world.advance(1_000);
    await send(order());
    venue.world.advance(50_000);
    expect(await ask('clearinghouseState')).toMatchObject({ time: before, assetPositions: [] });
    venue.world.advance(20_000);
    expect((await ask('clearinghouseState')).assetPositions).toHaveLength(1);
  });

  it('answers of different ages come in turn, and the log says which was which', async () => {
    await open({ ...CALM, servers: [{ share: 0.5, behindMs: 3_000 }] });
    venue.world.advance(60_000);
    const times = new Set<number>();
    for (let i = 0; i < 30; i += 1) times.add(venue.world.now() - (await ask('clearinghouseState')).time);
    expect([...times].sort()).toEqual([0, 3_000]);
    expect(new Set(venue.told.map((t) => t.behindMs))).toEqual(new Set([0, 3_000]));
  });

  it('an open line stays with its server', async () => {
    await open({ ...CALM, servers: [{ share: 1, behindMs: 5_000 }] });
    const heard: Dict[] = [];
    const ws = new WebSocket(venue.wsUrl);
    ws.on('message', (m) => heard.push(JSON.parse(String(m)) as Dict));
    await new Promise((resolve) => ws.once('open', resolve));
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'userFills', user: owner } }));
    await expect.poll(() => heard.length).toBe(2);
    await send(order());
    const fills = () => heard.filter((m) => m.channel === 'userFills' && !m.data.isSnapshot);
    venue.world.advance(4_000);
    expect((await throughout(50, fills, 10)).flat()).toEqual([]);
    venue.world.advance(2_000);
    await expect.poll(() => fills().length).toBe(1);
    ws.terminate();
  });
});

describe('faults', () => {
  const outcome = async (body: Dict): Promise<string> =>
    post('/exchange', body).then(
      async (r) => `${r.status} ${(await r.text()).slice(0, 9)}`,
      () => 'cut off',
    );
  it.each([
    ['lost', 'cut off', '0.0'],
    ['lost answer', 'cut off', '0.01'],
    ['500', '500 Internal ', '0.0'],
    ['502', '502 <html><he', '0.01'],
    ['429', '429 null', '0.0'],
    ['cut', '200 {"status"', '0.01'],
  ] as const)('an order with "%s": %s, and it holds %s', async (fault, says, holds) => {
    await open();
    venue.aim({ what: 'entry', fault });
    expect(await outcome(await signed(order()))).toBe(says);
    expect(position()).toBe(holds);
    // Used up.
    expect((await send(order())).status).toBe('ok');
  });

  it('an order nobody knows, a null, half an answer', async () => {
    await open();
    const cloid = `0x${'7'.padStart(32, '0')}`;
    await send(order({ c: cloid }));
    venue.aim({ what: 'orderStatus', fault: 'unknown' });
    expect(await ask('orderStatus', { oid: cloid })).toEqual({ status: 'unknownOid' });
    expect(await ask('orderStatus', { oid: cloid })).toMatchObject({ status: 'order' });
    venue.aim({ what: 'userFills', fault: 'null' });
    expect(await ask('userFills')).toBeNull();
    venue.aim({ what: 'userFills', fault: 'cut' });
    await expect(ask('userFills')).rejects.toThrow();
  });

  it('something happens while an answer is on its way', async () => {
    await open('calm', {});
    venue.aim({ what: 'clearinghouseState', waitAfterMs: 150 });
    const slow = ask('clearinghouseState');
    await expect.poll(() => venue.told.length).toBe(1);
    await send(order());
    expect((await slow).assetPositions).toEqual([]);
    venue.aim({ what: 'entry', meanwhile: () => void venue.marks({ BTC: '60000' }) });
    expect((await send(order())).response.data.statuses[0].error).toContain('could not immediately match');
  });

  it('more than 1,200 a minute is turned away, long lists weigh more, and nothing is done', async () => {
    await open({ ...CALM, isLimited: true });
    for (let i = 0; i < 60; i += 1) expect((await post('/info', { type: 'meta' })).status).toBe(200);
    const refused = await post('/info', { type: 'l2Book', coin: 'BTC' });
    expect([refused.status, refused.headers.get('retry-after'), await refused.text()]).toEqual([429, '10', 'null']);
    expect((await post('/exchange', await signed(order()))).status).toBe(429);
    expect([position(), venue.limit.refused]).toEqual(['0.0', 2]);
    venue.world.advance(61_000);
    expect((await send(order())).status).toBe('ok');
  });
  it('counts what every kind of request weighs, and opens ten connections and no eleventh', async () => {
    await open({ ...CALM, isLimited: true });
    await ask('clearinghouseState');
    await ask('predictedFundings');
    await send(order());
    expect(Object.fromEntries(venue.spent)).toEqual({
      clearinghouseState: { asked: 1, weight: 2, refused: 0 },
      predictedFundings: { asked: 1, weight: 20, refused: 0 },
      'exchange:entry': { asked: 1, weight: 1, refused: 0 },
    });
    const line = async (): Promise<WebSocket | null> => {
      const ws = new WebSocket(venue.wsUrl);
      return await new Promise((done) => ws.once('open', () => done(ws)).once('error', () => done(null)));
    };
    const lines: (WebSocket | null)[] = [];
    for (let i = 0; i < 11; i += 1) lines.push(await line());
    expect(lines.map((ws) => ws !== null)).toEqual([...Array.from({ length: 10 }, () => true), false]);
    expect(venue.stream.turnedAway).toBe(1);
  });

  it('partial fills and pieces are chosen by the dice, and a test can order one', async () => {
    await open({ ...CALM, partial: 1, pieces: 1 });
    const { filled } = (await send(order({ s: '0.1' }))).response.data.statuses[0];
    expect(Number(filled.totalSz)).toBeLessThan(0.1);
    expect((await ask('userFills')).length).toBeGreaterThan(1);
  });
});

describe('the same seed', () => {
  const story = async (seed: number, mix: MixName): Promise<string> => {
    venue = new PretendVenue({ mix: { ...MIXES[mix], reads: { ...MIXES[mix].reads, hangs: 0 } }, seed, startAt: START });
    await venue.listen();
    venue.deposit(owner, '10000');
    venue.world.advance(60_000);
    nonces = 0;
    for (let i = 0; i < 40; i += 1) {
      await (
        i % 4 === 0
          ? post('/exchange', await signed(order()))
          : post('/info', { type: i % 2 ? 'clearinghouseState' : 'userFills', user: owner })
      )
        .then((r) => r.text())
        .catch(() => null);
      venue.world.advance(700);
    }
    const all = venue.told.map((t) => `${t.what} ${t.behindMs} ${t.fault} ${t.answered}`).join('\n');
    await venue.close();
    return all;
  };
  it('gives the same run, another seed another one', async () => {
    const [first, again, other] = [await story(5, 'rare'), await story(5, 'rare'), await story(6, 'rare')];
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });
  it('ordinary days are mostly right, the worst ones are not, and calm ones always', () => {
    const wrong = (m: Mix): number => Object.values({ ...m.reads }).reduce((s, x) => s + x, 0) + m.servers.reduce((s, x) => s + x.share, 0);
    expect(wrong(CALM)).toBe(0);
    expect(wrong(ORDINARY)).toBeLessThan(0.35);
    expect(wrong(RARE)).toBeGreaterThan(0.4);
  });
});

describe('from another process', () => {
  it('is steered over /control with the same names', async () => {
    await open();
    const aim: Aim = { what: 'userFills', fault: '500' };
    const calls = [
      ['deposit', SHARER, '5'],
      ['marks', { BTC: '40000' }],
      ['money', 'withdraw', { user: owner, usdc: '-50', fee: '1' }],
      ['money', 'spotTransfer', { user: owner, usdc: '-50' }],
      ['money', 'deposit', { user: owner, usdc: '7' }, false],
      ['byHand', owner, { coin: 'BTC', size: '-0.02' }],
      ['aim', aim],
      ['truth', owner],
    ];
    const answers = (await (await post('/control', { do: calls })).json()) as any[];
    expect(answers.at(-1)).toMatchObject({ net: '9956.0', positions: { BTC: { size: '-0.02' } } });
    expect((await ask('userNonFundingLedgerUpdates', { startTime: 0 })).map((r: Dict) => r.delta.type)).toEqual([
      'deposit',
      'withdraw',
      'spotTransfer',
    ]);
    expect((await post('/info', { type: 'userFills', user: owner })).status).toBe(500);
    const log = (await (await fetch(`${venue.url}/control/log?from=2`)).json()) as Dict[];
    expect(log.map((e) => e.what)).toContain('filled by hand');
  });
});
