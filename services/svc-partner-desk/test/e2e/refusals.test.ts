import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { DeskView } from '@intafaced/partner-desk-contract';
import { USER_SIGNED_TYPES, splitSignature, userSignedTypedData } from '@intafaced/venue-hyperliquid';
import { type Person, addressOf, call, newWallet, signTyped } from '../support/client.js';
import { Running, plainEnv } from '../support/processes.js';
import type { ApiError } from '../support/api-error.js';
import { World } from '../support/world.js';

let world: World;
let leader: Person;
let member: Person;
let desk: DeskView;
/** Settings that the owner has to make, and what is said while one is blank. Each has a world of its own, which starts beside the first tests. */
const BLANK = [
  ['owner.app_fee_unset', 'PARTNER_DESK_APP_FEE_TENTHS_BP'],
  ['owner.leader_share_unset', 'PARTNER_DESK_LEADER_SHARE_MAX'],
  ['owner.early_share_unset', 'PARTNER_DESK_EARLY_SHARE'],
  ['owner.early_most_unset', 'PARTNER_DESK_EARLY_MOST'],
  ['owner.early_days_unset', 'PARTNER_DESK_EARLY_DAYS'],
  ['owner.builder_unset', 'PARTNER_DESK_BUILDER_ADDRESS'],
] as const;
const blank = new Map<string, Promise<World>>();
beforeAll(async () => {
  world = await World.open();
  for (const [, name] of BLANK) {
    const starting = World.open({ [name]: '' });
    // The test that needs it is told.
    starting.catch(() => undefined);
    blank.set(name, starting);
  }
  ({ leader, member, desk } = await world.desk());
});
afterAll(async () => {
  const worlds = await Promise.allSettled(blank.values());
  const closed = await Promise.allSettled([world?.close(), ...worlds.map((w) => (w.status === 'fulfilled' ? w.value.close() : undefined))]);
  for (const end of closed) if (end.status === 'rejected') throw end.reason;
});

const refused = (code: string) => expect.objectContaining({ code });
const messages = async () => (await world.venueState()).orderMessages;
const setBuilder = (values: Record<string, string>) => call(world.venueUrl, 'POST', '/_fake/user', { address: world.builder, ...values });

describe('the same request many times at once', () => {
  it('20 equal prepares are one order, and 20 submits place it once', async () => {
    const before = await messages();
    const prepared = await Promise.all(Array.from({ length: 20 }, () => member.prepare('twenty')));
    expect(new Set(prepared.map((p) => `${p.order.id}|${p.digest}`)).size).toBe(1);
    const signature = await member.sign(prepared[0]!);
    const answers = await Promise.all(Array.from({ length: 20 }, () => member.submit(prepared[0]!.order.id, signature)));
    expect(new Set(answers.map((a) => a.venueOrderId)).size).toBe(1);
    expect(answers[0]!.venueOrderId).not.toBeNull();
    expect((await messages()) - before).toBe(1);
    expect((await world.venueState()).orders.filter((o) => o.cloid === prepared[0]!.order.cloid)).toHaveLength(1);
  });

  it('a key is needed, and the same key for a different order is refused', async () => {
    await member.prepare('one-key');
    await expect(member.prepare('one-key', { size: '0.03' })).rejects.toEqual(refused('idempotency.key_reused'));
    await expect(member.prepare('')).rejects.toEqual(refused('idempotency.key_missing'));
  });

  it('20 different orders at once all go through, each once', async () => {
    const orders = await Promise.all(Array.from({ length: 20 }, (_, i) => member.trade(`many-${i}`)));
    expect(new Set(orders.map((o) => o.venueOrderId)).size).toBe(20);
  });
});

describe('a split that cannot be paid is refused before anything exists', () => {
  const some = (n: number, share: number) => Array.from({ length: n }, () => ({ address: addressOf(newWallet()), share }));
  it.each([
    ['split.no_recipient', () => []],
    ['split.too_many_recipients', () => some(6, 1000)],
    [
      'split.repeated_address',
      () => [
        { address: leader.address, share: 1 },
        { address: `0x${leader.address.slice(2).toUpperCase()}`, share: 1 },
      ],
    ],
    ['split.share_not_positive', () => some(1, 0)],
    ['split.share_not_positive', () => some(1, -5)],
    ['split.shares_above_whole', () => some(2, 50_001)],
    ['split.shares_above_leader_part', () => some(1, 80_001)],
    ['split.recipient_is_intafaced', () => [{ address: world.builder, share: 1 }]],
    ['split.recipient_is_nobody', () => [{ address: `0x${'0'.repeat(40)}`, share: 1 }]],
    ['split.recipient_not_on_venue', () => some(1, 1000)],
    ['split.recipient_not_on_venue', () => [{ address: addressOf(member.agent), share: 1000 }]],
  ])('%s', async (code, recipients) => {
    // A leader of its own each time: after three refusals that cost requests, the same one has to wait a minute.
    const by = await world.person('0');
    const own = await by.createDesk(`Of ${by.address.slice(2, 12)}`, [{ address: by.address, share: 1000 }]);
    await expect(by.createDesk('Refused', recipients())).rejects.toEqual(refused(code));
    await expect(by.newSplit(own.id, recipients())).rejects.toEqual(refused(code));
    expect((await by.get<DeskView>(`/v1/desks/${own.id}`)).split.version).toBe(1);
  });
});

describe('what a person reads', () => {
  const to = () => [{ address: leader.address, share: 1000 }];
  it.each(["Nino's group", 'Ana’s  group ', 'Équipe de nuit', '夜のグループ', 'نادي الليل', '🌙 Night & Day, 24/7'])(
    'a group can be named %s',
    async (name) => {
      const by = await world.person('0');
      const own = await by.createDesk(name, [{ address: by.address, share: 1000 }]);
      expect(own.name).toBe(name.replace(/\s+/g, ' ').trim());
    },
  );

  it('the invitation carries the name the leader wrote, or none', async () => {
    const by = await world.person('0');
    const own = await by
      .post<DeskView>('/v1/desks', { name: 'Night Shift', ledBy: ' @night  shift ', recipients: [{ address: by.address, share: 1000 }] })
      .catch((e: ApiError) => e);
    // A name begins with a letter, so the page sends it without the spaces around it.
    expect(own).toMatchObject({ code: 'request.invalid', details: { field: 'ledBy' } });
    const desk_ = await by.post<DeskView>('/v1/desks', {
      name: 'Night Shift',
      ledBy: '@night  shift',
      recipients: [{ address: by.address, share: 1000 }],
    });
    expect(desk_.ledBy).toBe('@night shift');
    expect(await call(world.serviceUrl, 'GET', `/v1/invites/${desk_.inviteCode}`)).toMatchObject({
      name: 'Night Shift',
      ledBy: '@night shift',
    });
    expect(await call(world.serviceUrl, 'GET', `/v1/invites/${desk.inviteCode}`)).toMatchObject({ ledBy: null });
    await expect(
      by.post('/v1/desks', { name: 'Late Shift', ledBy: '@intafaced', recipients: [{ address: by.address, share: 1000 }] }),
    ).rejects.toEqual(refused('desk.name_not_yours'));
  });

  it('a group cannot carry our name or the one of the exchange', async () => {
    for (const name of ['INTAFACED', 'Hyperliquid Support', 'іntаfасеd', 'ɪɴᴛᴀꜰᴀᴄᴇᴅ', 'Official exchange support'])
      await expect(leader.createDesk(name, to())).rejects.toEqual(refused('desk.name_not_yours'));
    expect((await leader.createDesk('(VIP)', to())).name, 'a bracket at the front is harmless').toBe('(VIP)');
  });

  // Catches: somebody who opens a group under another leader's name, or one that reads like it, and is paid by that leader's people.
  it('a group cannot carry the name of another group or its leader, and its own leader still can', async () => {
    const [first, second] = [await world.person('0'), await world.person('0')];
    const open = (by: typeof first, name: string, ledBy?: string) =>
      by.post<DeskView>('/v1/desks', { name, ...(ledBy ? { ledBy } : {}), recipients: [{ address: by.address, share: 1000 }] });
    await open(first, 'Harbour Lights', '@harbour');
    for (const [name, ledBy] of [
      ['harbour lights'],
      ['HarbоurLіghts'],
      ['Mine', '@Harbour'],
      ['Harbour'],
      ['Mine', 'Harbour Lights'],
    ] as const)
      await expect(open(second, name, ledBy), `${name} ${ledBy}`).rejects.toEqual(refused('desk.name_someone_elses'));
    expect((await open(first, 'Harbour Lights 2', '@harbour')).ledBy).toBe('@harbour');
    const both = await Promise.allSettled([open(first, 'Quay Nine'), open(second, 'Quay Nine')]);
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it.each([
    ['no name', '/v1/desks', () => ({ name: ' ', recipients: to() }), /^Give your group a name first/, 'name'],
    ['a name too long', '/v1/desks', () => ({ name: 'a'.repeat(61), recipients: to() }), /up to 60 characters/, 'name'],
    ['a formula', '/v1/desks', () => ({ name: '=1+1', recipients: to() }), /^This name can’t be used/, 'name'],
    ['text that turns round', '/v1/desks', () => ({ name: 'Nino\u202egroup', recipients: to() }), /^This name can’t be used/, 'name'],
    [
      'half an address',
      '/v1/desks',
      () => ({ name: 'A', recipients: [{ address: '0x12', share: 1 }] }),
      /^This address/,
      'recipients.0.address',
    ],
    ['no percentage', '/v1/desks', () => ({ name: 'A', recipients: [{ ...to()[0], share: 'x' }] }), /^This part/, 'recipients.0.share'],
    ['no amount', '/v1/orders/prepare', () => ({ coin: 'BTC', side: 'buy', size: 'x' }), /^This amount/, 'size'],
    ['nothing at all', '/v1/orders/prepare', () => ({}), /^Something in this couldn’t be read/, 'coin'],
  ])('%s is refused in a sentence, and the field stands beside it', async (_what, path, body, words, field) => {
    const error = await member.post(path, body()).then(
      () => null,
      (e: ApiError) => e,
    );
    expect(error).toMatchObject({ status: 400, code: 'request.invalid', details: { field, problem: expect.any(String) } });
    const read = error!.message.replace('400 request.invalid: ', '');
    expect(read).toMatch(words);
    expect(read).not.toMatch(/recipients|limitPrice|coin|expected|string|[:_{}[\]]/i);
  });
});

describe('who may do what', () => {
  it('only the leader sees the desk and its statement, and only the member sees their orders', async () => {
    await expect(member.get(`/v1/desks/${desk.id}`)).rejects.toEqual(refused('desk.not_yours'));
    await expect(member.statement(desk.id)).rejects.toEqual(refused('desk.not_yours'));
    await expect(member.statementAsLeader(desk.id)).rejects.toEqual(refused('desk.not_yours'));
    await expect(member.newSplit(desk.id, [{ address: member.address, share: 1 }])).rejects.toEqual(refused('desk.not_yours'));
    const { order } = await member.prepare('private');
    await expect(leader.order(order.id)).rejects.toEqual(refused('order.not_found'));
    await expect(leader.submit(order.id, `0x${'1b'.repeat(65)}`)).rejects.toEqual(refused('order.not_found'));
  });

  it('nobody is paid for their own trades, and one account is in one desk', async () => {
    await expect(leader.join(desk.id, desk.inviteCode)).rejects.toEqual(refused('member.earns_from_desk'));
    const other = await leader.createDesk('Second desk', [{ address: leader.address, share: 1000 }]);
    await expect(member.join(other.id, other.inviteCode)).rejects.toEqual(refused('member.already_in_a_desk'));
    await expect(member.join(desk.id, 'wrong')).rejects.toEqual(refused('invite.not_found'));
    await expect(leader.createDesk('Second desk', [{ address: leader.address, share: 1000 }])).rejects.toEqual(refused('desk.name_taken'));
  });

  it('a leader cannot try out whose wallet is in the desk: a payout address that is a member is taken like any other, and that member stops', async () => {
    const own = await world.desk();
    const stranger = await world.person();
    const answers = [];
    for (const address of [stranger.address, own.member.address]) {
      const view = await own.leader.newSplit(own.desk.id, [{ address, share: 1000 }]);
      answers.push(
        JSON.stringify({ ...view, split: { ...view.split, createdAt: '' } })
          .replaceAll(address, 'x')
          .replace(/"version":\d+/, ''),
      );
    }
    expect(answers[0]).toBe(answers[1]);
    await own.member.acceptSplit(own.desk.id, 3).catch(() => undefined);
    await expect(own.member.prepare('for-myself')).rejects.toEqual(refused('member.earns_from_desk'));
  });

  it("a stranger's signature places nothing, and the member can still sign after it", async () => {
    const p = await member.prepare('stranger');
    await expect(member.submit(p.order.id, await member.sign(p, newWallet()))).rejects.toEqual(refused('order.signer_not_yours'));
    await expect(member.submit(p.order.id, `0x${'00'.repeat(65)}`)).rejects.toEqual(refused('order.signature_wrong'));
    expect((await member.submit(p.order.id, await member.sign(p))).state).toBe('filled');
  });

  it('the fee approval must come from the main wallet', async () => {
    const newcomer = await world.person();
    const { approval } = await newcomer.join(desk.id, desk.inviteCode);
    await expect(newcomer.approve(desk.id, approval!, newcomer.agent)).rejects.toEqual(refused('approval.signature_wrong'));
  });
});

describe('orders that must not go out', () => {
  it('after leaving, and after joining again without signing', async () => {
    const trader = await world.member(desk);
    const old = await trader.prepare('old');
    const signature = await trader.sign(old);
    const before = await messages();
    const approval = (await trader.leave(desk.id)).approval!;
    expect((await trader.approve(desk.id, approval)).state).toBe('confirmed');
    await expect(trader.submit(old.order.id, signature)).rejects.toEqual(refused('member.not_in_a_desk'));
    const again = await trader.join(desk.id, desk.inviteCode);
    await expect(trader.submit(old.order.id, signature)).rejects.toEqual(refused('member.not_in_a_desk'));
    await expect(trader.prepare('new')).rejects.toEqual(refused('approval.too_low'));
    // The approval of the first time was replaced: it can never be sent again through us.
    await expect(trader.approve(desk.id, { ...again.approval!, approvalId: approval.approvalId })).resolves.toMatchObject({
      state: 'confirmed',
    });
    await expect(trader.prepare('new')).rejects.toEqual(refused('approval.too_low'));
    expect(await messages()).toBe(before);
  });

  it('when the approval was withdrawn at Hyperliquid itself between prepare and submit', async () => {
    const trader = await world.member(desk);
    const p = await trader.prepare('late');
    const signature = await trader.sign(p);
    const before = await messages();
    const nonce = Date.now() + 5;
    const fields = { hyperliquidChain: 'Testnet', maxFeeRate: '0%', builder: world.builder };
    const typed = userSignedTypedData(
      'HyperliquidTransaction:ApproveBuilderFee',
      USER_SIGNED_TYPES['HyperliquidTransaction:ApproveBuilderFee'],
      { ...fields, nonce: BigInt(nonce) },
    );
    const answer = await call(world.venueUrl, 'POST', '/exchange', {
      action: { type: 'approveBuilderFee', signatureChainId: '0x66eee', ...fields, nonce },
      nonce,
      signature: splitSignature(await signTyped(trader.wallet, typed)),
    });
    expect(answer).toMatchObject({ status: 'ok' });
    // What we know of the approval can be some minutes old. So this order goes out, and Hyperliquid refuses it: nobody pays anything.
    const order = await trader.submit(p.order.id, signature);
    expect(order).toMatchObject({ state: 'rejected', appFee: '0', venueSays: expect.stringContaining('not been approved') });
    expect(await messages()).toBe(before + 1);
    // From that refusal on we know better, and the next one does not go out.
    expect(await trader.get('/v1/me')).toMatchObject({ approvalNeeded: true, approvalHeld: { maximumFeePercent: '0%' } });
    await expect(trader.prepare('next')).rejects.toEqual(refused('approval.too_low'));
    expect(await messages()).toBe(before + 1);
  });

  it("when INTAFACED's fee account holds less than 100 USDC, or is in the wrong mode", async () => {
    const before = await messages();
    // Anybody can ask this. Why not is for whoever reads the service's log.
    const ready = async () => {
      const answer = await fetch(`${world.serviceUrl}/ready`);
      expect(await answer.json()).toEqual({ ok: answer.ok });
      return answer.status;
    };
    try {
      await setBuilder({ value: '99.99' });
      await world.restart();
      expect(await ready()).toBe(503);
      // The service is a process of its own: its line can arrive here after its answer.
      await world.service.says(/not ready: fee account balance/);
      await expect(member.prepare('poor')).rejects.toEqual(refused('builder.below_minimum'));
      await setBuilder({ value: '100', mode: 'unifiedAccount' });
      await world.restart();
      expect(await ready()).toBe(503);
      await expect(member.prepare('poor')).rejects.toEqual(refused('builder.wrong_account_mode'));
    } finally {
      // Also when something above fails: the tests after this one trade with the same fee account.
      await setBuilder({ value: '100', mode: 'default' });
      await world.restart();
    }
    expect(await ready()).toBe(200);
    await member.prepare('poor');
    expect(await messages()).toBe(before);
  });

  it.each([
    ['order.market_unknown', { coin: 'NOPE' }],
    ['order.market_unknown', { coin: 'OLD' }],
    ['order.size_invalid', { size: '0' }],
    ['order.size_invalid', { size: '0.0000001' }],
    ['order.price_invalid', { limitPrice: '50000.5' }],
    ['request.invalid', { size: JSON.parse('0.02') }],
    ['request.invalid', { size: '-1' }],
    ['request.invalid', { size: '1e3' }],
  ])('%s for %j', async (code, order) => {
    await expect(member.prepare('bad', order)).rejects.toEqual(refused(code));
  });

  it('when it was signed too late', async () => {
    const before = await messages();
    const p = await member.prepare('slow');
    // It stays ahead for the tests after this one: the clock of the venue does not run backwards.
    await world.set({ clockOffsetMs: 60_500 });
    await expect(member.submit(p.order.id, await member.sign(p))).rejects.toEqual(refused('order.expired'));
    expect(await messages()).toBe(before);
  });

  it("the venue's own refusal is passed on, is final, and pays nobody", async () => {
    expect(await member.trade('too-big', { size: '100' })).toMatchObject({
      state: 'rejected',
      mayRetryWithNewKey: true,
      venueSays: expect.stringContaining('Insufficient margin'),
      appFee: '0',
    });
    expect(await member.trade('no-match', { limitPrice: '40000' })).toMatchObject({ state: 'rejected', appFee: '0', paid: [] });
  });
});

describe('what the owner decides', () => {
  it.each(BLANK)('is refused by name while it is blank: %s', async (code, name) => {
    const by = await (await blank.get(name)!).person('0');
    await expect(by.createDesk('No fee', [{ address: by.address, share: 1000 }])).rejects.toEqual(refused(code));
  });

  it('a raised fee reaches a member only with a new signature', async () => {
    const trader = await world.member(desk);
    world.settings.PARTNER_DESK_APP_FEE_TENTHS_BP = '60';
    await world.restart();
    expect((await trader.trade('old-fee')).appFee).toBe('0.5');
    await leader.newSplit(desk.id, [{ address: leader.address, share: 50_000 }]);
    await expect(trader.prepare('new-fee')).rejects.toEqual(refused('split.not_accepted'));
    await expect(trader.join(desk.id, desk.inviteCode, { splitVersion: desk.split.version })).rejects.toEqual(
      refused('invite.terms_changed'),
    );
    await trader.joinAndApprove(desk);
    expect((await trader.trade('new-fee')).appFee).toBe('0.6');
  });
});

it('anything but the testnet is refused at the start', async () => {
  const starts = [
    ['https://api.example.com', 'test'],
    ['https://api.example.com', 'dev'],
    ['http://127.0.0.1:9', 'dev'],
    ['http://127.0.0.1.example.com', 'test'],
  ] as const;
  // Each is a process of its own that ends by itself.
  await Promise.all(
    starts.map(async ([url, appEnv]) => {
      const env = plainEnv({ APP_ENV: appEnv, HL_API_URL: url, DATABASE_URL: world.databaseUrl, DATABASE_POOL_MAX: '1' });
      await expect(new Running('service', ['dist/index.js'], env).finish(), `${url} in ${appEnv}`).rejects.toThrow(/refused/i);
    }),
  );
});

it('money rule, after everything above: the shares of every fill add up to the fee the venue charged, and no fill is lost', async () => {
  const venue = await world.venueState();
  const [sums] = await world.sql<{ fees: string; shares: string; fills: number }[]>`
    SELECT (SELECT sum(builder_fee) FROM partner_desk.fills)::text AS fees, (SELECT sum(amount) FROM partner_desk.fee_shares)::text AS shares,
           (SELECT count(*)::int FROM partner_desk.fills) AS fills`;
  const charged = venue.fills.reduce((sum, f) => sum + parseAmount(f.builderFee ?? '0'), 0n);
  expect(sums!.fills).toBe(venue.fills.length);
  expect(formatAmount(parseAmount(sums!.fees))).toBe(formatAmount(charged));
  expect(parseAmount(sums!.shares)).toBe(charged);
  await expect(world.sql`UPDATE partner_desk.fee_shares SET amount = amount + 0.000001`).rejects.toThrow(/do not equal the fee/);
  await expect(world.sql`UPDATE partner_desk.desk_splits SET fee_tenths_bp = 1`).rejects.toThrow(/never changed/);
});
