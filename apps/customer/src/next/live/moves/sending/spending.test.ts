/** Money into Spending and out of it: every dollar is in exactly one place, also when an answer is lost and somebody presses again. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dec, str } from '../../../../data/decimal';
import { leaveAsked } from '../../pay/asked';
import type { MoneyDraft, Where } from '../../../plug/money';
import { rowOf } from './rows';
import { FRIEND, OWNER, reviewed, T0, TILL, world, type World } from './sending.testkit';

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  return () => void vi.useRealTimers();
});
const START = { trading: '1000', wallet: '300', spending: '2400' };
const go = (from: Where, to: Where, amount: string | 'all' = '200'): MoneyDraft => ({ do: 'move', asset: 'USDC', amount, from, to });
const lies = ({ state }: World) => [state.trading, state.wallet, state.spending].map((one) => str(one));
const start = (more: Partial<typeof START> = {}) => {
  const w = world({ ...START, ...more });
  w.state.asksWho = false;
  return w;
};

describe('from the wallet into Spending', () => {
  it('goes once for three presses, and has arrived when Spending lets it be spent', async () => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('wallet', 'spending'));
    expect(made.words).toBe('Move 200 USDC from your wallet to Spending. It can be spent in about 60 seconds.');
    expect(made.must).toEqual([]);
    expect(made.preview).toMatchObject({
      fee: '0',
      arrives: '200',
      from: { before: '300', after: '100' },
      to: { before: '2400', after: '2600' },
    });
    const answers = await Promise.all([tab.send(made), tab.send(made), w.tab().send(made), tab.send(made)]);
    expect(answers.map((one) => one.result)).toEqual(['accepted', 'accepted', 'refused', 'accepted']);
    expect(w.chain.sent).toMatchObject([{ to: TILL, units: 200_000_000n }]);
    expect(w.row().move).toMatchObject({ kind: 'move', state: 'moving', from: { where: 'wallet' }, to: { where: 'spending' } });

    const { hash } = w.chain.sent[0]!;
    w.fill(hash, dec('200')!, 'pending');
    await tab.look();
    expect(w.row().move.steps.map((one) => [one.words, one.state])).toEqual([
      ['Your wallet sent it', 'done'],
      ['The network confirmed it', 'done'],
      ['It arrives in Spending', 'now'],
    ]);
    // the network has it, so the wallet shows the rest and all of that can go
    expect(tab.preview(go('wallet', 'spending', 'all'))).toMatchObject({ amount: '100', problems: [] });
    w.fill(hash, dec('200')!, 'available');
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Moved 200 USDC to Spending', now: { words: 'It is in Spending.' } });
    expect(lies(w)).toEqual(['1000', '100', '2600']);
  });

  // Catches: a move that never arrives because the bank forgot what it had seen when it started again.
  it('has arrived too when a bank that started again no longer lists it', async () => {
    const w = start();
    const tab = w.tab();
    await tab.send(await reviewed(tab, go('wallet', 'spending')));
    await tab.look();
    expect(w.row().move.state).toBe('moving');
    w.state.block += 40;
    await tab.look();
    expect(w.row().move.state).toBe('arrived');
  });

  // Catches: "on its way" for good about money for Spending that the network forgot.
  it('says of one that the network forgot that nobody knows, until it is there again', async () => {
    const w = start();
    const tab = w.tab();
    await tab.send(await reviewed(tab, go('wallet', 'spending')));
    const { hash } = w.chain.sent[0]!;
    const { count } = w.kept()[0]!;
    const until = T0 + 5 * 60_000;
    w.became.mockResolvedValue({ is: 'waits', hash, words: null, again: true, until });
    w.chain.count = count!;
    vi.setSystemTime(until - 1);
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: hash }]);
    vi.setSystemTime(until + 60_000);
    await tab.look();
    expect(w.row().move).toMatchObject({
      state: 'asking',
      now: { where: 'not known' },
      problem: expect.stringContaining('only one of the two can go through'),
    });
    vi.setSystemTime(until + 2 * 60_000);
    w.became.mockResolvedValue({ is: 'waits', hash, words: null, nonce: count! });
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: hash, why: null }]);
    w.fill(hash, dec('200')!, 'available');
    await tab.look();
    expect(w.row().move.state).toBe('arrived');
  });

  it('pays nothing to an address that changed since it was read', async () => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('wallet', 'spending'));
    w.state.till = FRIEND;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', words: expect.stringContaining('another place now') });
    expect(w.chain.sent).toEqual([]);
  });
});

describe('from trading into Spending', () => {
  const draft = go('trading', 'spending');
  const paidOut = (w: World) => (w.row().move.proof?.value ?? null)!;

  it('is one withdrawal to Spending’s own address, asks for no address, and has arrived when it can be spent', async () => {
    const w = start();
    w.state.outOn = 84_532;
    const tab = w.tab();
    const made = await reviewed(tab, draft);
    expect(made.words).toBe('Move 200 USDC from trading to Spending. 199 USDC can be spent in about 6 minutes.');
    expect(made.must).toEqual([]);
    expect(made.preview).toMatchObject({ fee: '1', arrives: '199', from: { after: '800' }, to: { before: '2400', after: '2599' } });
    await Promise.all([tab.send(made), tab.send(made)]);
    expect(w.paid).toMatchObject([{ amount: '200', destination: TILL }]);
    expect(w.row().move).toMatchObject({ state: 'moving', kind: 'move', from: { where: 'trading' }, to: { where: 'spending' } });

    w.paid[0]!.status = 'done';
    w.fill(paidOut(w), dec('199')!, 'pending');
    await tab.look();
    expect(w.row().move.steps.map((one) => [one.words, one.state])).toEqual([
      ['Your wallet signed it', 'done'],
      ['It left trading', 'done'],
      ['The network confirms it', 'done'],
      ['It arrives in Spending', 'now'],
    ]);
    w.fill(paidOut(w), dec('199')!, 'available');
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Moved 199 USDC to Spending · 1 USDC fee' });
    expect(lies(w)).toEqual(['800', '300', '2599']);
  });

  // Catches: a page that lets somebody go all the way to the wallet, although nothing leaves it while their account is frozen.
  it.each<[MoneyDraft, string]>([
    [go('wallet', 'spending'), 'Nothing can be sent from your wallet.'],
    [go('wallet', 'trading'), 'Nothing can be sent from your wallet.'],
    [{ do: 'send', asset: 'USDC', amount: '20', from: 'wallet', to: `0x${'ab'.repeat(20)}` }, 'Nothing can be sent from your wallet.'],
    [go('spending', 'wallet'), 'Nothing can be sent from Spending.'],
  ])('says before the press that a frozen account pays nothing: %o', async (draft, words) => {
    const w = world({ wallet: '300' });
    const tab = w.tab();
    w.state.frozen = true;
    expect(tab.preview(draft).problems[0]!.words).toBe(`Your account is frozen. ${words}`);
    expect(await tab.review(draft)).toEqual({ refused: 'next.frozen', words: `Your account is frozen. ${words}` });
    expect([w.state.prompts, w.kept().length]).toEqual([0, 0]);
    // Nobody can say: the wallet itself asks before it signs.
    for (const frozen of [null, false]) {
      w.state.frozen = frozen;
      expect(await tab.review(draft)).not.toMatchObject({ refused: 'next.frozen' });
    }
  });

  // Catches: somebody who goes all the way to the wallet with a payment that their own limit doesn't let go, and one who can't top up trading because of it.
  it('says at the review that a payment to an address is more than their limit, and never holds back what stays their own', async () => {
    const w = world({ wallet: '300' });
    const tab = w.tab();
    w.state.holds = 'Your limit lets $10.00 go now.';
    const pays = (from: 'wallet' | 'trading') => ({ do: 'send', asset: 'USDC', amount: '20', from, to: `0x${'ab'.repeat(20)}` }) as const;
    for (const from of ['wallet', 'trading'] as const)
      expect(await tab.review(pays(from))).toEqual({ refused: 'next.limit', words: 'Your limit lets $10.00 go now.' });
    expect([w.state.prompts, w.kept().length]).toEqual([0, 0]);
    for (const draft of [go('wallet', 'spending'), go('wallet', 'trading'), go('trading', 'wallet'), go('trading', 'spending')])
      expect(await tab.review(draft)).not.toMatchObject({ refused: 'next.limit' });
    w.state.holds = null;
    for (const from of ['wallet', 'trading'] as const) expect(await tab.review(pays(from))).not.toHaveProperty('refused');
  });

  // Catches: a deposit into their own protected account refused for a limit that doesn't count it, and a payment to somebody else, or while payments are stopped, let through with it.
  it('lets any amount into their own protected account, and only there', async () => {
    const w = world({ wallet: '300' });
    const tab = w.tab();
    const [mine, other] = [`0x${'5a'.repeat(20)}`, `0x${'ab'.repeat(20)}`];
    const pays = (to: string, from: 'wallet' | 'trading' = 'wallet') => ({ do: 'send', asset: 'USDC', amount: '20', from, to }) as const;
    const over = { refused: 'next.limit', words: 'Your limit lets $10.00 go now.' };
    w.state.holds = over.words;
    expect(await tab.review(pays(mine))).toEqual(over);
    w.state.protectedAt = mine;
    expect(await tab.review(pays(mine))).not.toHaveProperty('refused');
    expect(await tab.review(pays(other))).toEqual(over);
    // What the exchange pays out counts wherever it goes.
    expect(await tab.review(pays(mine, 'trading'))).toEqual(over);
    w.state.holds = w.state.stopped = 'You stopped payments.';
    expect(await tab.review(pays(mine))).toEqual({ refused: 'next.limit', words: 'You stopped payments.' });
  });

  // Catches: a page that lets somebody go all the way to the wallet with a move that it doesn't sign while payments are stopped.
  it('says at the review that nothing goes into Spending while payments are stopped, and lets them put money behind a trade', async () => {
    const w = world({ wallet: '300' });
    // The exchange pays Spending on the network where it stands.
    w.state.outOn = 84_532;
    const tab = w.tab();
    w.state.stopped = 'You stopped payments.';
    for (const draft of [go('wallet', 'spending'), go('trading', 'spending')])
      expect(await tab.review(draft)).toEqual({ refused: 'next.limit', words: 'You stopped payments.' });
    expect([w.state.prompts, w.kept().length]).toEqual([0, 0]);
    for (const draft of [go('wallet', 'trading'), go('trading', 'wallet'), go('spending', 'wallet')])
      expect(await tab.review(draft)).not.toMatchObject({ refused: 'next.limit' });
  });

  it('finds a lost answer again and pays nothing twice', async () => {
    const w = start();
    Object.assign(w.state, { outOn: 84_532, submit: 'cut after' });
    const tab = w.tab();
    const made = await reviewed(tab, draft);
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    expect(await tab.review(draft)).toMatchObject({ refused: 'next.held' });
    // the same amount to the wallet is another move
    expect(await tab.review(go('trading', 'wallet'))).not.toHaveProperty('refused');
    await w.tab().look();
    expect([w.paid.length, w.row().move.state]).toEqual([1, 'moving']);
  });

  it('says that it came back when the exchange didn’t pay it out', async () => {
    const w = start();
    w.state.outOn = 84_532;
    const tab = w.tab();
    await tab.send(await reviewed(tab, draft));
    w.paid[0]!.status = 'failed';
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'came back', now: { words: '200 USDC is in trading.' } });
  });

  it('says where to go instead when the exchange pays out on another network', async () => {
    const w = start();
    expect(w.tab().preview(draft).problems[0]!.words).toContain('can’t send to Spending');
    expect(await w.tab().review(draft)).toMatchObject({ refused: 'next.no_route' });
  });
});

describe('out of Spending', () => {
  it('pays the person’s own wallet once, however often it is pressed', async () => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('spending', 'wallet'));
    expect(made.words).toBe('Move 200 USDC from Spending to your wallet. 200 USDC arrives there on Base Sepolia.');
    expect(made.preview).toMatchObject({ from: { before: '2400', after: '2200' }, to: { before: '300', after: '500' } });
    await Promise.all([tab.send(made), tab.send(made), tab.send(made)]);
    await tab.look();
    expect([w.bank.asked, w.bank.paid.size, lies(w)]).toEqual([1, 1, ['1000', '500', '2200']]);
    expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Moved 200 USDC to your wallet', kind: 'move' });
    // the same again a moment later has to be meant
    const twice = await reviewed(tab, go('spending', 'wallet'));
    expect(twice.must).toMatchObject([{ id: 'again' }]);
    expect(await tab.send(twice)).toMatchObject({ result: 'refused', code: 'next.again' });
  });

  it.each([
    ['cut before', ['1000', '300', '2400'], ['1000', '300', '2400'], 'stopped'],
    ['cut halfway', ['1000', '300', '2200'], ['1000', '500', '2200'], 'arrived'],
    ['cut after', ['1000', '500', '2200'], ['1000', '500', '2200'], 'arrived'],
  ] as const)('finds out what became of a lost answer (%s), and pays nothing twice', async (cut, after, end, state) => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('spending', 'wallet'));
    w.state.bank = cut;
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    expect(lies(w)).toEqual(after);
    // pressed again: the same review is the same move, and the same amount doesn't go a second time
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    expect(await tab.review(go('spending', 'wallet'))).toMatchObject({ refused: 'next.held' });
    w.state.bank = 'open';
    // the page was opened again, and in the first minute nobody says that it never left
    const later = w.tab();
    await later.look();
    if (cut === 'cut before') expect(w.row().move.state).toBe('asking');
    vi.setSystemTime(T0 + 3 * 60_000);
    await later.look();
    await later.look();
    expect(w.row().move.state).toBe(state);
    expect(lies(w)).toEqual(end);
    expect(w.state.prompts).toBe(1);
  });

  it('takes no more than lies there, also when it became less after the review', async () => {
    const w = start();
    const tab = w.tab();
    expect(tab.preview(go('spending', 'wallet', '2400.000001')).problems).toMatchObject([
      { weight: 'stops', words: 'Available in Spending now: 2,400 USDC.' },
    ]);
    const made = await reviewed(tab, go('spending', 'wallet', 'all'));
    w.state.spending = dec('2399.999999')!;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', words: expect.stringContaining('lower than that') });
    expect(lies(w)).toEqual(['1000', '300', '2399.999999']);
  });

  it('asks who they are only where the bank wants to hear it, and pays once after that', async () => {
    const w = start();
    w.state.bank = 'asks who';
    const tab = w.tab();
    const made = await reviewed(tab, go('spending', 'wallet'));
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(w.proofs).toMatchObject([{ target: OWNER, amount: '200', fields: { moveId: [...w.bank.paid.keys()][0], direction: 'out' } }]);
    expect(lies(w)).toEqual(['1000', '500', '2200']);
    expect(w.state.prompts).toBe(1);
  });

  // Catches: "It never left" about money that Spending took from its book before it could answer.
  it.each([
    ['locked', 'asking', null],
    ['asks who', 'needs you', 'next.begun'],
  ] as const)(
    'never calls a move stopped that Spending has begun, when the bank says "%s" to the next question',
    async (says, state, stop) => {
      const w = start();
      const tab = w.tab();
      w.state.bank = 'cut halfway';
      expect(await tab.send(await reviewed(tab, go('spending', 'wallet')))).toMatchObject({ result: 'unanswered' });
      w.state.bank = says;
      const later = w.tab();
      await later.look();
      const { id } = w.row().move;
      expect(w.row().move).toMatchObject({ state, canStop: false });
      if (stop) {
        expect(await later.reply(id, 'stop')).toMatchObject({ refused: stop });
        expect(await later.reply(id, 'go on')).toEqual({ ok: true });
      } else w.state.bank = 'open';
      await later.look();
      await later.look();
      expect(w.row().move.state).toBe('arrived');
      expect([w.bank.paid.size, lies(w)]).toEqual([1, ['1000', '500', '2200']]);
    },
  );

  // Catches: the same after they confirmed it once more: that try was turned away, and the money that had left Spending was called "over".
  it('goes on with one that Spending has begun when the try after the confirmation is turned away', async () => {
    const w = start();
    const tab = w.tab();
    w.state.bank = 'cut halfway';
    await tab.send(await reviewed(tab, go('spending', 'wallet')));
    w.state.bank = 'asks who';
    await tab.look();
    const { id } = w.row().move;
    expect(w.row().move).toMatchObject({ state: 'needs you' });
    w.state.bank = 'locked';
    await tab.reply(id, 'go on');
    expect(w.row().move).toMatchObject({ state: 'asking' });
    w.state.bank = 'open';
    await tab.look();
    await tab.look();
    expect(w.row().move.state).toBe('arrived');
    expect([w.bank.paid.size, lies(w)]).toEqual([1, ['1000', '500', '2200']]);
  });

  it('lets no other move take the place of one that Spending has begun', async () => {
    const w = start();
    w.state.bank = 'cut halfway';
    const tab = w.tab();
    await tab.send(await reviewed(tab, go('spending', 'wallet')));
    w.state.bank = 'asks who';
    await tab.look();
    const { id } = w.row().move;
    await tab.send(await reviewed(tab, go('wallet', 'trading', '10')));
    expect(w.kept().find((one) => one.id === id)).toMatchObject({ is: 'confirm' });
  });

  it('leaves everything where it is when the wallet turns it down', async () => {
    const w = start();
    w.state.wallet_ = 'turns down';
    const tab = w.tab();
    // Catches: "It waits for your signature. Sign it" beside a press that is asking the wallet at that very moment.
    const during: unknown[] = [];
    w.state.onWallet = () => during.push([w.row().move.state, w.row().move.needs, w.row().move.now.words]);
    const answer = await tab.send(await reviewed(tab, go('spending', 'wallet')));
    expect(during).toEqual([['moving', null, 'Waiting for your wallet to sign.']]);
    expect(answer).toEqual({
      result: 'refused',
      code: 'next.wallet_rejected',
      words: 'Rejected in your wallet. Nothing was sent.',
    });
    expect(w.row().move).toMatchObject({
      state: 'stopped',
      canStop: false,
      needs: null,
      problem: 'Rejected in your wallet. Nothing was sent.',
      now: { where: 'spending', words: '200 USDC is in Spending.' },
    });
    expect([w.bank.asked, w.state.prompts]).toEqual([0, 1]);
  });
});

describe('from Spending to trading, by way of the wallet', () => {
  // Catches: money paid out of Spending by a yes in MetaMask to a question that somebody had gone back from.
  it('pays nothing out when they went back before the wallet they brought signed, and goes the whole way once it had', async () => {
    const w = start();
    const tab = w.broughtTab();
    w.state.onWallet = leaveAsked;
    expect(await tab.send(await reviewed(tab, go('spending', 'trading')))).toMatchObject({ result: 'refused', code: 'next.left' });
    expect([w.bank.asked, w.bank.paid.size, w.chain.sent.length, lies(w)]).toEqual([0, 0, 0, ['1000', '300', '2400']]);
    // Gone back after the first half had left: the second one is part of the same move, and only its own cancel ends it.
    w.state.onWallet = () => void (w.bank.paid.size > 0 && leaveAsked());
    expect(await tab.send(await reviewed(tab, go('spending', 'trading')))).toMatchObject({ result: 'accepted' });
    w.credit();
    expect([w.bank.paid.size, w.chain.sent.length, lies(w)]).toEqual([1, 1, ['1200', '300', '2200']]);
  });
  it('goes the whole way under one press', async () => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('spending', 'trading'));
    expect(made.preview).toMatchObject({ way: { legs: 2 }, from: { after: '2200' }, to: { before: '1000', after: '1200' } });
    expect(await tab.send(made)).toEqual({ result: 'accepted', move: made.id });
    // to the bank it is a move into the wallet and done: an "in" without its deposit is offered for finishing on today's front, and paid again there
    expect([...w.bank.paid.values()]).toMatchObject([{ direction: 'out', status: 'sent' }]);
    expect(w.chain.sent).toMatchObject([{ to: w.state.door, units: 200_000_000n }]);
    expect(w.row().move).toMatchObject({ state: 'moving', from: { where: 'spending' }, to: { where: 'trading' }, kind: 'move' });
    w.credit();
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Moved 200 USDC to trading' });
    expect(lies(w)).toEqual(['1200', '300', '2200']);
  });

  // Catches: money that waits in the wallet with nobody telling, because the page was closed between the two halves.
  it('waits in the wallet for the person when the page closed halfway, and goes on when they say so', async () => {
    const w = start();
    const tab = w.tab();
    const made = await reviewed(tab, go('spending', 'trading'));
    w.state.bank = 'cut after';
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    w.state.bank = 'open';
    const later = w.tab();
    await later.look();
    await later.look();
    const { move } = w.row();
    expect(move).toMatchObject({
      state: 'needs you',
      now: { where: 'wallet', words: '200 USDC is in your wallet.' },
      needs: { what: 'signature', words: 'It is in your wallet. Sign again to send it on to trading.' },
    });
    expect([w.chain.sent.length, lies(w)]).toEqual([0, ['1000', '500', '2200']]);
    await later.reply(move.id, { signature: 'yes' });
    w.credit();
    expect(lies(w)).toEqual(['1200', '300', '2200']);
    expect(w.bank.paid.size).toBe(1);
  });

  it('takes nothing out when it is less than the exchange credits', async () => {
    const tab = start().tab();
    expect(await tab.review(go('spending', 'trading', '4.99'))).toMatchObject({ words: expect.stringContaining('Minimum 5 USDC') });
  });
});

describe('whatever goes wrong', () => {
  it('leaves the sum of the three places as it was', async () => {
    let seed = 7;
    const dice = <T>(all: readonly T[]): T => all[(seed = (seed * 48_271) % 2_147_483_647) % all.length]!;
    const w = start();
    let at = T0;
    for (let i = 0; i < 120; i += 1) {
      const tab = w.tab();
      const [from, to] = dice([
        ['wallet', 'spending'],
        ['spending', 'wallet'],
        ['spending', 'trading'],
      ] as const);
      w.state.bank = dice(['open', 'open', 'cut before', 'cut halfway', 'cut after']);
      w.state.wallet_ = dice(['signs', 'signs', 'turns down', 'lost after', 'lost before']);
      const made = await tab.review(go(from, to, dice(['5', '17.35', '80.000001'])));
      if (!('refused' in made)) await Promise.all([tab.send(made, { accept: ['again'] }), tab.send(made, { accept: ['again'] })]);
      const { state, chain, bank } = w;
      if (dice([true, false])) await w.tab().look();
      // what the network has reaches the other side
      for (const [k, one] of chain.sent.entries()) {
        if (one.to === TILL && !bank.came.some((each) => each.txHash === one.hash)) w.fill(one.hash, one.units * 10n ** 12n, 'available');
        if (one.to === state.door && !w.seen.some((each) => each.txHash === one.hash)) w.credit(k);
      }
      const flying = [...bank.paid.values()].filter((one) => one.status === 'opening').reduce((sum, one) => sum + dec(one.amount)!, 0n);
      expect(str(state.trading + state.wallet + state.spending + flying)).toBe('3700');
      vi.setSystemTime((at += 20 * 60_000));
    }
    w.state.bank = 'open';
    for (let i = 0; i < 3; i += 1) await w.tab().look();
    expect([...w.bank.paid.values()].filter((one) => one.status !== 'sent')).toEqual([]);
    expect(w.kept().filter((one) => one.is === 'asking' && one.kind === 'payout')).toEqual([]);
    expect(str(w.state.trading + w.state.wallet + w.state.spending)).toBe('3700');
    expect(w.bank.paid.size).toBeGreaterThan(10);
  });
});

describe('a reviewed payday', () => {
  const key = 'pay-yourself:rule:11000000-0000-4000-8000-000000000000:1788787200000';
  const bill: MoneyDraft = { do: 'move', from: 'trading', to: 'spending', asset: 'USDC', amount: '200', payday: key };
  it('uses one key for the venue and the weekly proposal and records the actual nonce after acceptance', async () => {
    const w = start();
    w.state.outOn = 84_532;
    const recorded = vi.fn(async () => {});
    const tab = w.paydayTab({ allowed: () => true, recorded });
    const made = await reviewed(tab, bill);
    await Promise.all([tab.send(made), tab.send(made)]);
    expect(w.paid).toMatchObject([{ amount: '200', destination: TILL }]);
    expect(w.prepared.has(key)).toBe(true);
    expect(recorded).toHaveBeenCalledWith(key, OWNER, '200', w.prepared.get(key)!.nonce);
    expect(recorded).toHaveBeenCalledTimes(1);
    // Catches: a payday nobody can tell from any other move into Spending.
    expect(w.kept().map((one) => rowOf(one, {}, Date.now()).move.payday)).toEqual([key]);
    const plain = await reviewed(tab, { do: 'move', from: 'trading', to: 'spending', asset: 'USDC', amount: '30' });
    await tab.send(plain);
    expect(w.kept().filter((one) => rowOf(one, {}, Date.now()).move.payday === undefined)).toHaveLength(1);
  });
  // Catches: a payday for the wallet that lands somewhere else, is paid twice, or goes while the bank still sends paydays to Spending.
  it('goes into the own wallet once where the bank lets paydays go there, and nowhere else under that name', async () => {
    const w = start();
    const asked: string[] = [];
    const tab = w.paydayTab({ allowed: (_key, _owner, _amount, into) => (asked.push(into), into === 'wallet'), recorded: async () => {} });
    const home: MoneyDraft = { ...bill, to: 'wallet' };
    const made = await reviewed(tab, home);
    expect(made.preview.arrives).toBe('199');
    await Promise.all([tab.send(made), tab.send(made)]);
    expect(w.paid).toMatchObject([{ amount: '200', destination: OWNER }]);
    expect(new Set(asked)).toEqual(new Set(['wallet']));
    expect(w.kept().map((one) => rowOf(one, {}, Date.now()).move)).toMatchObject([{ payday: key, to: { where: 'wallet' } }]);
    w.state.outOn = 84_532;
    expect(await tab.review(bill)).toMatchObject({ refused: 'next.payday' });
  });
  it('does not send when trades need more after the review, or without a current limit', async () => {
    const w = start();
    w.state.outOn = 84_532;
    let fresh = true;
    const recorded = vi.fn(async () => {});
    const tab = w.paydayTab({ allowed: () => fresh, recorded });
    const made = await reviewed(tab, bill);
    fresh = false;
    expect((await tab.send(made)).result).toBe('refused');
    expect(w.paid).toHaveLength(0);
    expect(recorded).not.toHaveBeenCalled();
    expect(await w.tab().review(bill)).toMatchObject({ refused: 'next.payday' });
  });
  it.each([true, false])('if the stop goes while signing, checks the venue before reporting a refusal (answer %s)', async (settle) => {
    const w = start();
    w.state.outOn = 84_532;
    w.state.settle = settle;
    let allowed = true;
    w.state.onWallet = () => {
      allowed = false;
    };
    const recorded = vi.fn(async () => {});
    const tab = w.paydayTab({ allowed: () => allowed, recorded });
    const answer = await tab.send(await reviewed(tab, bill));
    expect(w.state.prompts).toBe(1);
    expect(w.paid).toHaveLength(0);
    expect(recorded).not.toHaveBeenCalled();
    if (settle) {
      expect(answer).toMatchObject({ result: 'refused', code: 'next.payday' });
      expect(answer).toMatchObject({ words: expect.stringContaining('Review payday again') });
      expect(w.prepared.get(key)?.withdrawn).toBe(true);
    } else {
      expect(answer.result).toBe('unanswered');
    }
  });
});
