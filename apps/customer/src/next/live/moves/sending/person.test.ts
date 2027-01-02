import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveAsked } from '../../pay/asked';
import { add, dec, str, sub, ZERO } from '../../../../data/decimal';
import { APP_CHAIN_ID } from '../../../../features/protocol/plain';
import { clockTime } from '../../../../shared/time';
import type { MoneyDraft, MoneyPreview } from '../../../plug/money';
import type { WalletChainState } from '../../money/reads';
import { pursesFromReads } from './index';
import { purseFor, type Purse } from './person';
import { rowOf } from './rows';
import { DOLLAR, FAST, FRIEND, into, KNOWS, out, OWNER, reviewed, T0, toFriend, world, type Tab } from './sending.testkit';

const MINUTE = 60_000;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  return () => void vi.useRealTimers();
});
const words = async (tab: Tab, draft: MoneyDraft): Promise<string> => {
  const answer = await tab.review(draft);
  return 'refused' in answer ? answer.words : 'reviewed';
};
const ids = (must: readonly { must: string; id?: string }[]) => must.map((one) => one.id ?? one.must);

describe('sending to somebody out of the wallet', () => {
  it('sends exactly what was read, to exactly that address, once for three presses and a later one', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const made = await reviewed(tab, toFriend('wallet'));
    expect(made.words).toBe(`Send 20 USDC from your wallet to ${FRIEND} on Base Sepolia.`);
    expect(made.preview).toMatchObject({ amount: '20', fee: '0', arrives: '20', to: null, from: { before: '80', after: '60' } });
    // Catches: "Fee: None" over a line that names what the network takes, and one warning written twice.
    expect(made.preview.gas).toEqual({ asset: 'ETH', amount: '0.000065', worth: '0.13', most: { amount: '0.000195', worth: '0.39' } });
    expect([made.words, ...made.preview.problems.map((one) => one.words)].join(' ').match(/can’t undo/g)).toHaveLength(1);
    // Catches: two proofs of the same thing. The one that is typed is asked for, and it says that the address is new.
    expect(made.must).toEqual([{ must: 'last four', words: 'New address. Type its last four characters.' }]);
    await Promise.all([tab.send(made, KNOWS), tab.send(made, KNOWS), tab.send(made, KNOWS)]);
    expect(await tab.send(made, KNOWS)).toEqual({ result: 'accepted', move: made.id });
    expect(w.chain.sent).toMatchObject([{ to: FRIEND, token: DOLLAR, units: 20_000_000n, count: 4 }]);
    expect(w.row().move).toMatchObject({ kind: 'send', state: 'moving', to: { where: 'somebody', address: FRIEND } });
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Sent 20 USDC to 0x5aae…eaed', now: { where: 'somebody' } });
  });

  // Catches: "It arrived" about a payment whose block the network takes back a moment later, and the same money counted as leaving twice meanwhile.
  it('has arrived only once its block is final', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    w.state.block = 1;
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    for (const height of [1, 2, 3]) {
      w.state.block = height;
      await tab.look();
      const { move } = w.row();
      expect(move).toMatchObject({
        state: 'moving',
        endedAt: null,
        expected: null,
        now: { words: 'Arrived. The network can still reverse it for a few minutes.' },
      });
      expect(move.steps.map(({ state }) => state)).toEqual(['done', 'done', 'now']);
    }
    expect((await reviewed(tab, toFriend('wallet', '10'))).preview.from?.before).toBe('60');
    const [it] = w.chain.sent.splice(0);
    w.state.tells = false;
    vi.setSystemTime(Date.now() + MINUTE);
    await tab.look();
    expect(w.row().move.now.words, 'its block was taken back').not.toMatch(/there|arrived/);
    w.chain.sent.push(it!);
    w.state.block = 4;
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', now: { where: 'somebody' } });
    expect(w.row().move.steps.every(({ state }) => state === 'done')).toBe(true);
  });

  it('keeps the network’s fee back when it sends the network’s own coin, also when it sends all of it', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, toFriend('wallet', 'all', 'ETH'));
    const { amount, fee, arrives } = made.preview;
    expect([amount, fee]).toEqual(['1', '0.000195']);
    expect(str(add(dec(fee)!, dec(arrives)!))).toBe(amount);
    await tab.send(made, KNOWS);
    expect(w.chain.sent).toMatchObject([{ to: FRIEND, token: null, units: dec(arrives)! }]);
    expect(str(w.state.gas)).toBe(fee);
  });

  it('sends nothing before the last four characters are typed and each named risk is agreed to', async () => {
    const w = world({ wallet: '80' });
    w.state.contract = true;
    const tab = w.tab();
    const made = await reviewed(tab, toFriend('wallet'));
    expect(ids(made.must)).toEqual(['last four', 'contract']);
    expect(await tab.send(made)).toMatchObject({ code: 'next.last_four' });
    expect(await tab.send(made, { ...KNOWS, lastFour: 'aeda' })).toMatchObject({ code: 'next.last_four' });
    expect(await tab.send(made, { ...KNOWS, lastFour: '' })).toMatchObject({ code: 'next.last_four' });
    expect(await tab.send(made, { ...KNOWS, accept: [] })).toMatchObject({ code: 'next.not_agreed' });
    expect([w.chain.sent.length, w.state.prompts, w.kept().length]).toEqual([0, 0, 0]);
    expect(await tab.send(made, KNOWS)).toMatchObject({ result: 'accepted' });
  });

  it('names an address that only looks like a known one, and says when nobody could check', async () => {
    const w = world({ wallet: '80' });
    const alike = `${FRIEND.slice(0, 6)}${'0'.repeat(32)}${FRIEND.slice(-4)}`;
    w.state.known = { to: [alike], whole: false };
    w.state.contract = null;
    const { must } = await reviewed(w.tab(), toFriend('wallet'));
    expect(ids(must)).toEqual(['last four', 'alike', 'contract']);
    expect(must.map((one) => one.words).join(' ')).toMatch(/couldn’t check whether.*only looks similar.*couldn’t check whether/);
    w.state.known = { to: [FRIEND], whole: false };
    w.state.contract = false;
    expect(ids((await reviewed(w.tab(), toFriend('wallet'))).must)).toEqual(['last four']);
  });

  it.each(['lost after', 'lost before'] as const)('answer %s it reached the network: nothing goes out twice', async (way) => {
    const w = world({ wallet: '80' });
    // One that they brought: only what the network shows can tell.
    w.state.ours = false;
    w.state.wallet_ = way;
    const tab = w.tab();
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'unanswered' });
    w.state.wallet_ = 'signs';
    const again = w.tab();
    expect(await again.review(toFriend('wallet'))).toMatchObject({ refused: 'next.held' });
    await again.look();
    vi.setSystemTime(T0 + 11 * MINUTE);
    await again.look();
    expect(w.kept()).toMatchObject([way === 'lost after' ? { is: 'left', tx: w.chain.sent[0]!.hash } : { is: 'over', doubt: true }]);
    expect(w.chain.sent).toHaveLength(way === 'lost after' ? 1 : 0);
    expect(ids((await reviewed(again, toFriend('wallet'))).must)).toContain('again');
  });

  it.each([
    ['another person', { to: `0x${'ab'.repeat(20)}` }],
    ['another amount', { units: 20_000_001n }],
    ['another coin', { token: `0x${'cd'.repeat(20)}` }],
  ])('never takes a payment of %s for the one that got no answer', async (_, other) => {
    const w = world({ wallet: '80' });
    // One that they brought: only what the network shows can tell.
    w.state.ours = false;
    w.state.wallet_ = 'lost before';
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    const mine = { hash: '0xother', to: FRIEND, token: DOLLAR, units: 20_000_000n, at: T0 };
    w.state.others = [{ ...mine, ...other }];
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'asking', tx: null }]);
    w.state.others = [mine];
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: '0xother' }]);
  });

  it('finds one payment for one confirmation: the second of two alike isn’t the first', async () => {
    const w = world({ wallet: '80' });
    // One that they brought: only what the network shows can tell.
    w.state.ours = false;
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    w.state.wallet_ = 'lost before';
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'unanswered' });
    await tab.look();
    expect(
      w
        .kept()
        .map((one) => one.is)
        .sort(),
    ).toEqual(['asking', 'left']);
  });

  // Catches: "it is in your wallet" about one that waits under another number than the wallet was asked to give it.
  it('asks for one of a brought wallet only by the number that the network shows', async () => {
    const w = world({ wallet: '80' });
    w.state.ours = false;
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    const { hash, count } = w.chain.sent[0]!;
    // The network hasn't shown it, so what is free under the number it was asked to have says nothing.
    w.became.mockImplementation(async (_, __, { nonce }) => (nonce === null ? { is: 'waits', hash, words: null } : { is: 'unseen' }));
    for (const minutes of [1, 30]) {
      vi.setSystemTime(T0 + minutes * MINUTE);
      await tab.look();
      expect(w.kept(), `${minutes}`).toMatchObject([{ is: 'left', tx: hash, count: null }]);
    }
    w.became.mockResolvedValueOnce({ is: 'waits', hash, words: null, nonce: count + 3 });
    vi.setSystemTime(T0 + 31 * MINUTE);
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', count: count + 3 }]);
    vi.setSystemTime(T0 + 32 * MINUTE);
    await tab.look();
    expect(w.became.mock.lastCall?.[2]).toMatchObject({ nonce: count + 3, hash });
  });

  // Catches: a payment that stands as on its way for good, because no network ever showed it.
  it('says after an hour that nobody knows what became of one that no network ever showed', async () => {
    const w = world({ wallet: '80' });
    w.state.ours = false;
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    w.became.mockResolvedValue({ is: 'waits', hash: w.chain.sent[0]!.hash, words: null });
    vi.setSystemTime(T0 + 61 * MINUTE);
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'over', ended: 'not known', doubt: true }]);
    expect(w.row().move?.words).not.toMatch(/in your wallet/);
  });

  it('never says that it didn’t leave on a network nobody lists, once the network took a payment', async () => {
    const w = world({ wallet: '80' });
    // One that they brought: only what the network shows can tell.
    w.state.ours = false;
    Object.assign(w.state, { wallet_: 'lost after', lists: false, keepsBlocks: false });
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    vi.setSystemTime(T0 + 30 * MINUTE);
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'asking', problem: expect.stringContaining('most likely went out') });
    expect(await tab.review(toFriend('wallet'))).toMatchObject({ refused: 'next.held' });
  });

  // Catches: a screen that works out by itself what became of a payment from the wallet we made.
  it.each([
    ['lost after', { is: 'left' }, 1],
    ['lost before', { is: 'over', why: 'It was never sent. The money is in your wallet.', doubt: false }, 0],
  ] as const)('answer %s our service has it: that service says so, and at once', async (way, then, out) => {
    const w = world({ wallet: '80' });
    // Whatever the network lists or counts is no answer here.
    Object.assign(w.state, { wallet_: way, tells: false });
    w.state.others = [{ hash: '0xother', to: FRIEND, token: DOLLAR, units: 20_000_000n, at: T0 }];
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    await tab.look();
    vi.setSystemTime(T0 + 30 * MINUTE);
    await tab.look();
    expect(w.kept(), 'without an answer nobody says anything').toMatchObject([{ is: 'asking', tx: null }]);
    expect(await tab.review(toFriend('wallet'))).toMatchObject({ refused: 'next.held' });
    w.state.tells = true;
    vi.setSystemTime(T0 + 31 * MINUTE);
    await tab.look();
    expect(w.kept()).toMatchObject([then]);
    expect(w.chain.sent).toHaveLength(out);
  });

  // Catches: "send it again" for one whose number another payment has, or two rows for one payment.
  it('says of one that another took the place of that it is over, and of one pressed twice that it went out once', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    w.state.wallet_ = 'lost before';
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    const first = w.kept()[0]!;
    w.became.mockResolvedValueOnce({ is: 'replaced' });
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'over', why: expect.stringContaining('Replaced by another transaction from your wallet') }]);

    vi.setSystemTime(T0 + MINUTE);
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    w.state.wallet_ = 'signs';
    vi.setSystemTime(T0 + 62 * MINUTE);
    w.state.tells = false;
    await tab.look();
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    w.state.tells = true;
    vi.setSystemTime(T0 + 63 * MINUTE);
    await tab.look();
    const now = w.kept().filter(({ id }) => id !== first.id);
    expect(now.map(({ is }) => is).sort()).toEqual(['left', 'over']);
    expect(now.find(({ is }) => is === 'over')).toMatchObject({ why: expect.stringContaining('only the later one went out') });
    // Catches: "it is in your wallet" about money that left under the later row.
    const old = now.find(({ is }) => is === 'over')!;
    expect(rowOf(old, {}, Date.now()).move).toMatchObject({
      state: 'stopped',
      now: { where: 'not known', words: expect.not.stringContaining('in your wallet') },
    });
    expect(w.chain.sent).toHaveLength(1);
  });

  // Catches: "it is in your wallet" about money that another payment, or this very one, may have taken along.
  it('says that the money is in the wallet only where that is certain, however it ended', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    w.state.wallet_ = 'lost before';
    await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
    const over = { ...w.kept()[0]!, is: 'over' as const };
    const told = (more: Partial<typeof over>): string => rowOf({ ...over, ...more }, {}, Date.now()).move.now.words;
    expect(over.count).not.toBe(null);
    for (const tx of [null, `0x${'ab'.repeat(32)}`]) {
      for (const ended of ['replaced', 'once', 'unseen', 'not known', null] as const)
        for (const count of [null, 0])
          expect(told({ ended, tx, count, ...(ended ? {} : { count: 0 }) }), `${ended}`).not.toMatch(/in your wallet/);
      expect(told({ ended: 'never', tx })).toMatch(/in your wallet/);
      expect(told({ ended: 'turned down', back: true, tx })).toMatch(/in your wallet/);
    }
    // From before it was written down how it ended.
    expect(told({ ended: null, count: null, doubt: true })).toBe('Its outcome is unknown.');
    // It never came as far as the wallet.
    expect(told({ ended: null, count: null })).toMatch(/in your wallet/);
  });

  // Catches: a row that offers to confirm once more what went out already: as soon as the first one is in, that pays twice.
  it('asks with the time of the first one before exactly the same goes out again', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    w.state.wallet_ = 'had it';
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'refused', code: 'wallet.twice' });
    const { move } = w.row();
    expect(move).toMatchObject({ state: 'stopped', needs: null, canStop: false, now: { where: 'not known' } });
    expect(await tab.reply(move.id, { passkey: true } as never)).toMatchObject({ refused: 'next.not_here' });
    expect(w.state.prompts).toBe(1);

    const again = await reviewed(tab, toFriend('wallet'));
    const asks = again.must.find((one) => one.must === 'accept' && one.id === 'again');
    expect(asks?.words).toBe(`You sent 20 USDC this way at ${clockTime(Date.now() - 3 * MINUTE)}. Send another?`);
    w.state.wallet_ = 'signs';
    expect(await tab.send(again, { ...KNOWS, accept: ['contract', 'terms'] })).toMatchObject({ result: 'refused' });
    expect(w.state.prompts, 'nobody said yes to another one').toBe(1);
    expect(await tab.send(again, KNOWS)).toMatchObject({ result: 'accepted' });
    expect(w.state.prompts).toBe(2);
  });

  it('never says that nothing left when the browser stops keeping things while the wallet has it', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    w.state.onWallet = () => void (w.state.keeps = false);
    const made = await reviewed(tab, toFriend('wallet'));
    expect(await tab.send(made, KNOWS)).toMatchObject({ result: 'unanswered', move: made.id });
    Object.assign(w.state, { onWallet: null, keeps: true });
    await w.tab().look();
    expect(w.kept()).toMatchObject([{ is: 'left' }]);
    expect(w.chain.sent).toHaveLength(1);
  });

  // Catches: terms agreed to, and money sent, by a yes in MetaMask to a question that somebody had gone back from.
  it('agrees to nothing and sends nothing when they went back before the wallet they brought signed the text', async () => {
    const w = world({ wallet: '80' });
    w.state.terms = 'needed';
    const tab = w.broughtTab();
    w.state.onWallet = leaveAsked;
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ code: 'next.left' });
    expect([w.state.terms, w.state.prompts, w.chain.sent.length, w.kept().length]).toEqual(['needed', 1, 0, 0]);
  });
  it('asks for the text once, signs exactly that text, and sends nothing when it changed or was turned down', async () => {
    const w = world({ wallet: '80' });
    w.state.terms = 'needed';
    const tab = w.tab();
    const old = await reviewed(tab, toFriend('wallet'));
    expect(old.must.at(-1)).toEqual({ must: 'accept', id: 'terms', words: 'It is my own money.' });
    expect(await tab.send(old, { ...KNOWS, accept: [] })).toMatchObject({ code: 'next.not_agreed' });
    w.state.version = 'v2';
    expect(await tab.send(old, KNOWS)).toMatchObject({ code: 'next.terms' });
    w.state.wallet_ = 'turns down';
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ code: 'next.not_agreed' });
    expect([w.chain.sent.length, w.kept().length]).toEqual([0, 0]);
    w.state.wallet_ = 'signs';
    expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'accepted' });
    expect(w.texts.at(-1)).toBe('I agree to v2');
    expect(ids((await reviewed(tab, toFriend('wallet', '5'))).must)).not.toContain('terms');
  });

  it.each([
    ['unset', 'next.terms_unset'],
    ['unread', 'next.terms_unread'],
  ] as const)('sends nothing while the text is %s', async (terms, refused) => {
    const w = world({ wallet: '80' });
    w.state.terms = terms;
    expect(await w.tab().review(toFriend('wallet'))).toMatchObject({ refused });
  });

  it('counts a payment that is still out, whether it goes to trading or to somebody', async () => {
    const w = world({ wallet: '80' });
    w.state.wallet_ = 'lost before';
    const tab = w.tab();
    await tab.send(await reviewed(tab, into('50')));
    expect(await words(tab, toFriend('wallet', '40'))).toBe('Available in your wallet now: 30 USDC.');
    await tab.send(await reviewed(tab, toFriend('wallet', '10')), KNOWS);
    expect(await words(tab, into('25'))).toBe('Available in your wallet now: 20 USDC.');
  });

  it('never offers an unread payment as spare money, and counts it again once the list returns', async () => {
    const w = world({ wallet: '80' });
    w.state.wallet_ = 'lost before';
    const tab = w.tab();
    await tab.send(await reviewed(tab, into('50')));
    const key = `if.next.money.${OWNER}.broken`;
    const all: MoneyDraft[] = [toFriend('wallet', 'all'), { do: 'move', from: 'wallet', to: 'spending', asset: 'USDC', amount: 'all' }];
    w.text.set(key, '{');
    for (const draft of all) {
      const answer = await tab.review(draft);
      expect(answer).toMatchObject({ refused: 'next.no_memory' });
      expect(tab.preview(draft)).toMatchObject({
        amount: null,
        arrives: null,
        way: null,
        problems: [{ field: 'account', weight: 'stops', words: answer.words }],
      });
    }
    w.text.delete(key);
    for (const draft of all) expect(tab.preview(draft).amount).toBe('30');
  });

  it('counts each coin for itself, also while one of them is still out', async () => {
    const w = world({ wallet: '80' });
    w.state.wallet_ = 'lost before';
    const tab = w.tab();
    await tab.send(await reviewed(tab, toFriend('wallet', '0.5', 'ETH')), KNOWS);
    expect((await reviewed(tab, toFriend('wallet', 'all'))).preview.amount).toBe('80');
  });

  it('stops when what pays the network is gone, right before it leaves', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const made = await reviewed(tab, toFriend('wallet'));
    w.state.gas = 1n;
    expect(await tab.send(made, KNOWS)).toMatchObject({
      result: 'refused',
      words: 'Your wallet has too little to pay the network fee. Nothing was sent.',
    });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([0, 0]);
  });

  // Catches: "Arrives 0.5 ETH" in the form, and 0.499805 in the review of the very same payment.
  it('says the same figures in the form and in the review, where the fee comes off the coin itself', async () => {
    const w = world(),
      figures = ({ amount, fee, arrives, gas }: MoneyPreview) => ({ amount, fee, arrives, gas });
    w.state.ownFee = '0.000065';
    const tab = w.tab(),
      form = tab.preview(toFriend('wallet', '0.5', 'ETH'));
    expect(form).toMatchObject({ amount: '0.5', fee: '0.000195', arrives: '0.499805' });
    expect(form.problems.filter((one) => one.weight === 'stops')).toEqual([]);
    // Asked for whoever gets it, as the review does: a contract takes more than an ordinary address.
    expect(w.state.ownFeeTo).toBe(FRIEND);
    expect(figures((await reviewed(tab, toFriend('wallet', '0.5', 'ETH'))).preview)).toEqual(figures(form));
    w.state.ownFee = undefined;
    expect(tab.preview(toFriend('wallet', '0.5', 'ETH')).problems).toMatchObject([{ weight: 'stops', reading: true }]);
    w.state.ownFee = null;
    expect(tab.preview(toFriend('wallet', '0.5', 'ETH')).problems[0]!.words).toMatch(/^Network fee unavailable/);
  });

  it('stops when the network got dearer than what was kept back, or less is there, right before it leaves', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const all = await reviewed(tab, toFriend('wallet', 'all', 'ETH'));
    w.state.gasPrice = 3n * 10n ** 9n;
    expect(await tab.send(all, KNOWS)).toMatchObject({ result: 'refused' });
    w.state.gasPrice = 10n ** 9n;
    const made = await reviewed(tab, toFriend('wallet', '60'));
    w.state.wallet = dec('59')!;
    expect(await tab.send(made, KNOWS)).toMatchObject({ result: 'refused', words: expect.stringContaining('Not enough in your wallet') });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([0, 0]);
  });

  it.each([
    ['', 'Paste the recipient’s address.'],
    ['mara.eth', 'Names can’t be looked up here. Paste the address.'],
    ['0x1234', 'Not a valid address.'],
    // one letter in the other case
    ['0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'This address has a typo. Copy it again.'],
    [`0x${'0'.repeat(40)}`, 'Nobody owns this address. Anything sent there is lost.'],
    [OWNER, 'This is your own wallet.'],
    [DOLLAR, 'This is the coin’s own contract address. Anything sent there is lost.'],
  ])('refuses the address "%s"', async (to, said) => {
    const w = world({ wallet: '80' });
    expect(await words(w.tab(), toFriend('wallet', '20', 'USDC', to))).toBe(said);
    if (to !== DOLLAR)
      expect(w.tab().preview(toFriend('wallet', '20', 'USDC', to)).problems[0]).toEqual({ field: 'to', words: said, weight: 'stops' });
  });

  it.each([
    [{}, '80.5', 'USDC', 'Available in your wallet now: 80 USDC.'],
    [{}, '1', 'BTC', 'Your wallet holds no BTC that can be sent.'],
    [
      { wallet: 0n, namesakes: [{ asset: 'USDC', amount: '25' }] },
      '4.27',
      'USDC',
      'The 25 USDC in your wallet are another coin with the same name, so they can’t be sent from here.',
    ],
    [{ gas: 0n }, '1', 'USDC', 'Your wallet needs some ETH on Base Sepolia first for the network fee.'],
    [{ gas: 1n }, '1', 'USDC', 'Your wallet has too little to pay the network fee. Nothing was sent.'],
    [{ gasPrice: null }, '1', 'USDC', 'Network fee unavailable right now. Nothing was sent. Try again in a moment.'],
    [{ node: false }, '1', 'USDC', 'Your wallet couldn’t be read. Nothing was sent. Try again in a moment.'],
    [{}, '0.0001', 'ETH', 'Enter more than the fee of 0.000195 ETH.'],
  ])('refuses %o', async (broken, amount, asset, said) => {
    const w = world({ wallet: '80' });
    Object.assign(w.state, broken);
    expect(await words(w.tab(), toFriend('wallet', amount, asset))).toBe(said);
  });
});

describe('sending to somebody out of trading', () => {
  it('confirms, signs and pays out to that address, once', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, toFriend('trading'));
    expect(made.words).toBe(`Send 20 USDC from trading to ${FRIEND}. 19 USDC arrives there on Main Net in about 5 minutes.`);
    expect(ids(made.must)).toEqual(['last four']);
    expect(await tab.send(made)).toMatchObject({ code: 'next.last_four' });
    expect(w.proofs).toHaveLength(0);
    await Promise.all([tab.send(made, KNOWS), tab.send(made, KNOWS)]);
    expect(w.paid).toMatchObject([{ destination: FRIEND, amount: '20', networkFee: '1' }]);
    expect(w.proofs).toMatchObject([{ fields: { destination: FRIEND, amount: '20' } }]);
    expect(w.row()).toMatchObject({ listed: 'withdrawal:100', move: { kind: 'send', to: { address: FRIEND } } });
    expect(ids((await reviewed(tab, toFriend('trading'))).must)).toEqual(['last four', 'again']);
  });

  it('doesn’t take money that went to the person’s own wallet for money that went to somebody', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab, out('20')));
    expect(ids((await reviewed(tab, toFriend('trading'))).must)).toEqual(['last four']);
  });

  it('is closed until the person is verified, before anything is asked of them', async () => {
    const w = world();
    w.state.verified = false;
    expect(w.tab().preview(toFriend('trading')).problems[0]!.words).toContain('Until your identity is verified');
    expect(await w.tab().review(toFriend('trading'))).toMatchObject({ refused: 'next.unverified' });
    expect(await w.tab().review(toFriend('trading', '20', 'ETH'))).toMatchObject({ refused: 'next.unverified' });
    expect([w.state.proofs, w.state.prompts]).toEqual([0, 0]);
  });

  it('says which network it arrives on, also on a faster way', async () => {
    const w = world();
    w.state.fast = [{ ...FAST }];
    w.state.hides = [1];
    const made = await reviewed(w.tab(), toFriend('trading'));
    expect(made.words).toContain('on Fast Net in about 20 seconds');
    expect(made.preview.problems.map((one) => one.words)).toContain('It arrives on Fast Net. Make sure the recipient accepts USDC there.');
  });

  // Catches: one network with two names, "Base Sepolia" under Add money and the exchange's own word for it under Send.
  it('calls a network by the name it has everywhere else, whatever the exchange calls it', async () => {
    const w = world();
    w.state.fast = [{ ...FAST, chainId: 84_532, network: 'a name of the exchange' }];
    w.state.hides = [1];
    const made = await reviewed(w.tab(), toFriend('trading'));
    expect(made.words).toContain('on Base Sepolia in about 20 seconds');
    expect(made.preview.problems.map((one) => one.words)).toContain(
      'It arrives on Base Sepolia and isn’t real money. Make sure the recipient accepts USDC there.',
    );
  });

  it('lets no play money out, and leaves the wallet open while the exchange plays', async () => {
    const w = world({ wallet: '80' });
    w.state.practice = true;
    expect(await w.tab().review(toFriend('trading'))).toMatchObject({ refused: 'next.practice' });
    expect(await words(w.tab(), toFriend('wallet'))).toBe('reviewed');
  });
});

/** The same numbers every time, so that a failure can be run again. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

describe('whatever goes wrong while somebody is paid', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('each confirmation pays once, that person and that amount (%i)', async (seed) => {
    const roll = dice(seed * 104_729);
    const pick = <T>(of: readonly T[]): T => of[Math.floor(roll() * of.length)]!;
    const w = world({ trading: '500.123456', wallet: '300.654321' });
    const start = add(w.state.trading, w.state.wallet);
    const other = `0x${'ab'.repeat(20)}`;
    let tabs = [w.tab(), w.tab()];
    const confirmed = new Map<string, { to: string; amount: string; arrives: string; coin: string; from: string }>();
    for (let turn = 0; turn < 20; turn += 1) {
      Object.assign(w.state, {
        submit: pick(['open', 'open', 'cut before', 'cut after', 'dearer']),
        wallet_: pick(['signs', 'signs', 'turns down', 'lost after', 'lost before']),
        gasPrice: pick([10n ** 9n, 10n ** 9n, 3n * 10n ** 9n, null]),
        networkFee: pick(['1', '1', '1.5', null]),
        list: roll() > 0.2,
        lists: roll() > 0.3,
        settle: roll() > 0.2,
        terms: pick(['agreed', 'agreed', 'needed']),
        reverts: roll() < 0.1,
      });
      const [from, coin] = pick([
        ['wallet', 'USDC'],
        ['wallet', 'ETH'],
        ['trading', 'USDC'],
      ] as const);
      const draft = toFriend(
        from,
        pick(coin === 'ETH' ? ['0.01', '0.2'] : ['10', '25.5', '77.777777', 'all']),
        coin,
        pick([FRIEND, other]),
      );
      const tab = pick(tabs);
      const made = await tab.review(draft);
      if (!('refused' in made)) {
        const { amount, fee, arrives } = made.preview;
        expect(str(add(dec(arrives)!, dec(fee)!))).toBe(amount);
        if (roll() < 0.3) Object.assign(w.state, { gasPrice: pick([10n ** 9n, 4n * 10n ** 9n]), networkFee: pick(['1', '2']) });
        const to = 'to' in made.draft ? made.draft.to : '';
        const given = roll() < 0.8 ? { ...KNOWS, lastFour: to.slice(-4) } : {};
        const answers = await Promise.all([tab.send(made, given), tab.send(made, given), pick(tabs).send(made, given)]);
        if (answers.some((one) => one.result !== 'refused')) confirmed.set(made.id, { to, amount: amount!, arrives: arrives!, coin, from });
      }
      for (const one of w.kept())
        if (one.is === 'confirm' || one.is === 'sign') await pick(tabs).reply(one.id, pick(['go on', 'go on', 'stop'] as const));
      if (roll() < 0.3) tabs = [w.tab(), w.tab()];
      vi.setSystemTime(Date.now() + pick([5_000, 70_000, 11 * MINUTE]));
      await pick(tabs).look();

      expect(new Set(w.paid.map((one) => one.key)).size).toBe(w.paid.length);
      for (const one of w.paid) {
        const asked = confirmed.get(w.kept().find((each) => each.key === one.key)!.id)!;
        expect(one.destination).toBe(asked.to);
        expect(dec(one.amount)! <= dec(asked.amount)!).toBe(true);
        expect(sub(dec(one.amount)!, dec(one.networkFee)!) >= dec(asked.arrives)!).toBe(true);
      }
      // every payment on the network has a confirmation of its own: that coin, that person, exactly what was read
      const open = [...confirmed.values()].filter((one) => one.from === 'wallet');
      for (const one of w.chain.sent) {
        const units = one.token === null ? one.units : one.units * 10n ** 12n;
        const at = open.findIndex(
          (each) => each.to === one.to && each.coin === (one.token === null ? 'ETH' : 'USDC') && dec(each.arrives) === units,
        );
        expect(at).toBeGreaterThanOrEqual(0);
        open.splice(at, 1);
      }
      const away = w.paid.reduce((sum, one) => add(sum, add(dec(one.amount)!, dec(one.beside)!)), ZERO);
      const gone = w.chain.sent.reduce((sum, one) => (one.token === null || one.failed ? sum : add(sum, one.units * 10n ** 12n)), ZERO);
      expect(add(add(w.state.trading, w.state.wallet), add(away, gone))).toBe(start);
    }
  });
});

// Catches: dollars taken from another network than the one the address stands on, because more of them lie there (31 Dec 2026).
it('takes a coin from the network that was named, and from no other', () => {
  const at = (network: string, has: string | null): Purse => ({
      coin: 'USDC',
      chainId: network.length,
      network,
      token: DOLLAR,
      decimals: 6,
      has: has === null ? null : dec(has),
    }),
    purses = [at('Arbitrum Sepolia', '900'), at('Base Sepolia', '50')];
  expect(purseFor(purses, 'USDC', '20')?.network).toBe('Arbitrum Sepolia');
  expect(purseFor(purses, 'USDC', '20', 'Base Sepolia')?.network).toBe('Base Sepolia');
  // Not enough there is said as that, and never made up for from elsewhere.
  expect(purseFor(purses, 'USDC', '60', 'Base Sepolia')?.network).toBe('Base Sepolia');
  expect(purseFor(purses, 'USDC', '20', 'Base')).toBeNull();
  expect(purseFor([at('Base Sepolia', null), at('Arbitrum Sepolia', '900')], 'USDC', '20', 'Base Sepolia')).toBeNull();
});

describe('pursesGlance from shared wallet reads', () => {
  const up = {
    chainId: APP_CHAIN_ID,
    deposit: { chainId: APP_CHAIN_ID, token: DOLLAR, tokenDecimals: 6, address: OWNER, asset: 'USDC' },
  };
  const freshRows = [
    { symbol: 'ETH', token: null, amount: '1.5' },
    { symbol: 'USDC', token: DOLLAR, amount: '80' },
  ];
  const chainOf = (over: { late?: boolean; kept?: true; unread?: string[]; rows?: typeof freshRows } = {}): WalletChainState => ({
    chainId: APP_CHAIN_ID,
    state: {
      value: {
        ok: true,
        chainId: APP_CHAIN_ID,
        address: OWNER,
        block: '1',
        asOf: new Date(T0).toISOString(),
        rows: over.rows ?? freshRows,
        unread: over.unread ?? [],
        ...(over.kept ? { kept: true } : {}),
      },
      at: T0,
      ...(over.late ? { late: true } : {}),
    },
    sure: () => true,
    listed: null,
  });

  // Catches: stale (`late`) or retained (`kept`) balances from money/reads.ts shown as spendable in Send preview.
  it('returns fresh balances and treats late or retained (kept) wallet reads as unknown (has: null)', () => {
    const fresh = pursesFromReads(up, [chainOf()]);
    expect(fresh.map(({ coin, has }) => [coin, has])).toEqual([
      ['ETH', dec('1.5')],
      ['USDC', dec('80')],
    ]);

    const late = pursesFromReads(up, [chainOf({ late: true })]);
    expect(late.map(({ coin, has }) => [coin, has])).toEqual([
      ['ETH', null],
      ['USDC', null],
    ]);

    const retained = pursesFromReads(up, [chainOf({ kept: true })]);
    expect(retained.map(({ coin, has }) => [coin, has])).toEqual([
      ['ETH', null],
      ['USDC', null],
    ]);

    const unreadUsdc = pursesFromReads(up, [chainOf({ rows: [freshRows[0]!], unread: ['USDC'] })]);
    expect(unreadUsdc.map(({ coin, has }) => [coin, has])).toEqual([
      ['ETH', dec('1.5')],
      ['USDC', null],
    ]);
  });
});
