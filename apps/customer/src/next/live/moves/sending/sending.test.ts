import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withDepositAccount } from '@intafaced/venue-contracts';
import { add, dec, str, sub, ZERO } from '../../../../data/decimal';
import { transferCalldata } from '../../../../features/protocol/wallet/transfer';
import type { MoneyDraft } from '../../../plug/money';
import { leaveAsked } from '../../pay/asked';
import { accountHeard } from '../../../../shared/account-stands';
import { CONFIRM_IN_BROWSER } from '../../../../shared/passkeys-here';
import { LOADING } from '../../store';
import { depositIn, rowOf } from './rows';
import { FAST, FRIEND, into, KNOWS, out, OWNER, reviewed, T0, toFriend, world, type Tab, type World } from './sending.testkit';

const MINUTE = 60_000;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  return () => void vi.useRealTimers();
});
const words = async (tab: Tab, draft: MoneyDraft): Promise<string> => {
  const answer = await tab.review(draft);
  return 'refused' in answer ? answer.words : 'reviewed';
};

describe('one confirmation takes money out once', () => {
  it('pays one withdrawal for three presses and a later one, of exactly what was read, to the person’s own wallet', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(made.words).toBe('Take 100 USDC out of trading. 99 USDC arrives in your wallet on Main Net in about 5 minutes.');
    expect(made.preview).toMatchObject({
      amount: '100',
      fee: '1',
      arrives: '99',
      from: { before: '1000', after: '900' },
      to: { after: '99' },
    });
    const answers = await Promise.all([tab.send(made), tab.send(made), tab.send(made)]);
    answers.push(await tab.send(made));
    expect(new Set(answers.map((one) => JSON.stringify(one)))).toEqual(new Set([JSON.stringify({ result: 'accepted', move: made.id })]));
    expect(w.paid).toMatchObject([{ amount: '100', networkFee: '1', destination: OWNER }]);
    expect(w.proofs).toMatchObject([
      { target: w.paid[0]!.key, amount: '100', fields: { destination: OWNER, withdrawalKey: w.paid[0]!.key } },
    ]);
    expect([w.state.submits, w.state.prompts]).toEqual([1, 1]);
  });

  // Catches: money that arrived long ago called "on its way, any moment" on every new page, until the exchange's list was read.
  it('keeps a withdrawal that arrived as arrived, also while the exchange’s list isn’t read', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const unread = () => rowOf(w.kept()[0]!, {}, Date.now()).move;
    await tab.look();
    expect(unread()).toMatchObject({ state: 'moving', endedAt: null });
    w.paid[0]!.status = 'done';
    await tab.look();
    expect(unread()).toMatchObject({ state: 'arrived', words: 'Moved 99 USDC to your wallet · 1 USDC fee' });
    expect(unread().endedAt).not.toBeNull();
  });

  // Catches: somebody without a passkey sent away to add one, where the service lets the money leave without it.
  it('asks nobody who they are where the service doesn’t', async () => {
    const w = world();
    w.state.asksWho = false;
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(await tab.send(made)).toEqual({ result: 'accepted', move: made.id });
    expect([w.proofs.length, w.paid.length, w.state.prompts]).toEqual([0, 1, 1]);
    expect(w.row().move.steps.map((one) => one.words)).not.toContain('Confirm it’s you');
  });

  it('counts what the exchange takes beside it into the fee, and signs for the rest on the way that was read', async () => {
    const w = world();
    w.state.fast = [{ ...FAST }];
    const tab = w.tab();
    expect(tab.preview(out()).way!.id).toBe('trading-wallet-USDC-standing');
    w.state.hides = [1];
    const made = await reviewed(tab);
    expect(made.preview).toMatchObject({ amount: '100', fee: '1.25', arrives: '98.75' });
    expect(made.words).toContain('on Fast Net in about 20 seconds');
    // the name it has in the list of ways that a screen shows
    expect(made.preview.way!.id).toBe('trading-wallet-USDC');
    expect(made.steps[1]).toBe('Your wallet signs for 98.95 USDC. The Exchange charges 1.05 USDC on top');
    await tab.send(made);
    expect(w.paid).toMatchObject([{ amount: '98.95', route: { chainId: 43_114, networkFee: '0.2', openingFee: '1' } }]);
    expect(str(w.state.trading)).toBe('900');
    const all = await reviewed(tab, out('all'));
    expect(all.preview.amount).toBe('900');
    await tab.send(all);
    expect(str(w.state.trading)).toBe('0');
  });

  it.each(['cut before', 'cut after'] as const)('answer %s it reached the exchange: after a reload nothing goes out twice', async (way) => {
    const w = world();
    w.state.submit = way;
    const first = w.tab();
    const made = await reviewed(first);
    expect(await first.send(made)).toMatchObject({ result: 'unanswered', move: made.id });
    expect(w.row().move).toMatchObject({ state: 'asking', now: { where: 'not known' }, canStop: false });
    w.state.submit = 'open';
    const again = w.tab();
    expect(await again.review(out())).toMatchObject({ refused: 'next.held' });
    await again.look();
    expect(w.kept()).toMatchObject([
      way === 'cut after' ? { is: 'left' } : { is: 'over', why: 'It was never sent. The money is in your trading account.' },
    ]);
    expect(w.row().move.state).toBe(way === 'cut after' ? 'moving' : 'stopped');
    expect([w.state.submits, w.paid.length]).toEqual([1, way === 'cut after' ? 1 : 0]);
  });

  it('never says "it never left" while the list of withdrawals can’t be read or calls it unanswered', async () => {
    const w = world();
    Object.assign(w.state, { submit: 'cut after', list: true, shows: false });
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    w.state.list = false;
    await tab.look();
    w.state.list = true;
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'asking' }]);
    w.state.shows = true;
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left' }]);
  });

  it('asks on after the page went away while it was being sent', async () => {
    const w = world();
    const first = w.tab();
    let away: Promise<unknown> | null = null;
    w.state.submit = 'cut after';
    w.state.onWallet = () => (away = Promise.resolve(w.text.size));
    await first.send(await reviewed(first));
    await away;
    const [key, row] = [...w.text][0]!;
    w.text.set(key, JSON.stringify({ ...JSON.parse(row), is: 'going' }));
    const tab = w.tab();
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left' }]);
    expect(w.state.submits).toBe(1);
  });

  // Catches: edge.module_killed or edge.upstream_unwired ending a withdrawal and clearing its step-up approval instead of keeping it open to retry.
  it.each(['edge.module_killed', 'edge.upstream_unwired'] as const)(
    'keeps a withdrawal waiting with its approval when prepare returns %s (project-state#5683)',
    async (code) => {
      const w = world();
      w.state.prepareFail = { code, message: 'Something went wrong. Try again.', afterApproval: true };
      const tab = w.tab();
      const made = await reviewed(tab);
      const first = await tab.send(made);
      expect(first).toEqual({ result: 'accepted', move: made.id });
      expect(w.kept()[0]).toMatchObject({ is: 'sign', approval: 'approval-1', why: 'Prepare unread.' });
      expect(w.row().move.state).toBe('needs you');
      expect(w.proofs).toHaveLength(1);
      expect(w.paid).toHaveLength(0);

      w.state.prepareFail = null;
      const resumed = await tab.reply(made.id, 'go on');
      expect(resumed).toEqual({ ok: true });
      expect(w.proofs).toHaveLength(1);
      expect(w.paid).toHaveLength(1);
    },
  );

  it('pays once when two tabs confirm at once, and refuses what was read before the other one left', async () => {
    const w = world();
    const [a, b] = [w.tab(), w.tab()];
    const [one, two, three] = [await reviewed(a), await reviewed(b), await reviewed(b, out('30'))];
    const results = (await Promise.all([a.send(one), b.send(two)])).map((answer) => answer.result);
    expect(results).toEqual(['accepted', 'refused']);
    expect(await b.send(three)).toMatchObject({ result: 'refused', code: 'next.turn_passed' });
    expect(w.paid).toMatchObject([{ amount: '100' }]);
  });

  it('refuses figures that were read while the same move still waited for its code, once that one went out', async () => {
    const w = world();
    w.state.proof = 'code';
    const [a, b] = [w.tab(), w.tab()];
    const first = await reviewed(a);
    await a.send(first);
    const second = await reviewed(b);
    expect(second.must).toEqual([]);
    expect(await a.reply(first.id, { code: '123456' })).toEqual({ ok: true });
    expect(await b.send(second)).toMatchObject({ result: 'refused', code: 'next.turn_passed' });
    expect((await reviewed(b)).must).toHaveLength(1);
    expect(w.paid).toHaveLength(1);
  });

  it('gives a second press the answer of the first, however long the person takes to confirm', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    let done = () => undefined as void;
    const waits = new Promise<void>((resolve) => (done = resolve));
    w.confirm.mockImplementationOnce(async () => {
      await waits;
      return { ok: true, data: { stepUpApprovalId: 'approval-1' } };
    });
    const presses = [tab.send(made), tab.send(made)];
    await vi.advanceTimersByTimeAsync(7_000);
    done();
    expect(await Promise.all(presses)).toEqual([
      { result: 'accepted', move: made.id },
      { result: 'accepted', move: made.id },
    ]);
    expect(w.paid).toHaveLength(1);
  });

  it('says that another tab is sending when that takes longer than a few seconds', async () => {
    const w = world();
    const [a, b] = [w.tab(), w.tab()];
    const [one, two] = [await reviewed(a), await reviewed(b, out('30'))];
    let done = () => undefined as void;
    const waits = new Promise<void>((resolve) => (done = resolve));
    w.confirm.mockImplementationOnce(async () => {
      await waits;
      return { ok: true, data: { stepUpApprovalId: 'approval-1' } };
    });
    const first = a.send(one);
    const second = b.send(two);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(await second).toMatchObject({ code: 'next.busy' });
    done();
    expect(await first).toMatchObject({ result: 'accepted' });
    expect(w.paid).toHaveLength(1);
  });

  it('asks whether the same amount is meant once more, also when another device sent the first', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    vi.setSystemTime(T0 + 5 * MINUTE);
    const again = await reviewed(tab);
    expect(again.must).toEqual([{ must: 'accept', id: 'again', words: 'Once more: 100 USDC already went this way 5 minutes ago.' }]);
    expect(await tab.send(again)).toMatchObject({ result: 'refused', code: 'next.again' });
    expect(w.paid).toHaveLength(1);
    expect((await reviewed(tab, out('30'))).must).toEqual([]);
    expect(await tab.send(again, { accept: ['again'] })).toMatchObject({ result: 'accepted' });
    expect(w.paid).toHaveLength(2);
    w.elsewhere.push({ nonce: '7', amount: '70', unanswered: false, askedAt: new Date().toISOString() });
    expect((await reviewed(tab, out('70'))).must).toHaveLength(1);
  });

  it('counts what has no answer as gone, also what another device sent, and holds the same amount back', async () => {
    const w = world({ trading: '150' });
    Object.assign(w.state, { submit: 'cut before', settle: false });
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    expect(await words(tab, out('60'))).toBe('Available in trading now: 50 USDC.');
    w.elsewhere.push({ nonce: '7', amount: '20', unanswered: true, askedAt: new Date(T0 - 60 * MINUTE).toISOString() });
    expect((await reviewed(tab, out('all'))).preview).toMatchObject({ amount: '30', arrives: '29' });
    expect(await tab.review(out('20'))).toMatchObject({ refused: 'next.held' });
  });

  // Catches: a form that only says how much may leave, while the exchange has said which order keeps the rest.
  it('says why no more may leave, where the exchange says it', async () => {
    const w = world({ trading: '50' }),
      reason = 'Your waiting ETH order can open a trade, so up to $303.30 stays behind it.';
    Object.assign(w.state, { says: [reason] });
    expect(await words(w.tab(), out('60'))).toBe(`Available in trading now: 50 USDC. ${reason}`);
    expect(await words(w.tab(), out('30'))).not.toContain(reason);
  });

  it('goes on with the same withdrawal when the confirmation ran out, under the key it was made with', async () => {
    const w = world();
    w.state.approvalGood = false;
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(w.row().move).toMatchObject({ state: 'needs you', needs: { what: 'go on' }, canStop: true, now: { where: 'trading' } });
    w.state.approvalGood = true;
    expect(await tab.reply(made.id, 'go on')).toEqual({ ok: true });
    expect(w.prepared.size).toBe(1);
    expect(w.paid).toHaveLength(1);
  });

  it('takes a code where no passkey is. A wrong one lets nothing out, and a used one nothing more', async () => {
    const w = world();
    w.state.proof = 'code';
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(w.row().move.needs).toMatchObject({ what: 'code' });
    expect(await tab.reply(made.id, 'go on')).toMatchObject({ refused: 'next.code_first' });
    expect(await tab.reply(made.id, { code: '000000' })).toMatchObject({ refused: 'auth.mfa_invalid' });
    expect([w.paid.length, w.state.prompts]).toEqual([0, 0]);
    expect(await w.tab().reply(made.id, { code: '123 456' })).toEqual({ ok: true });
    expect(w.paid).toHaveLength(1);
    expect(await tab.reply(made.id, { code: '123456' })).toMatchObject({ refused: 'next.not_here' });
    expect(w.state.submits).toBe(1);
  });

  // Catches: "You do not have access to this" said to somebody who only has to add a passkey, and a move called back that lists still call moving.
  it('says what is missing where no passkey and no code app is, and names a move by how it ended', async () => {
    const w = world();
    w.state.proof = 'none';
    const tab = w.tab();
    const made = await reviewed(tab);
    await tab.send(made);
    expect(w.row().move).toMatchObject({
      state: 'needs you',
      words: 'Not moved yet: 99 USDC to your wallet · 1 USDC fee',
      now: { where: 'trading' },
    });
    expect(w.row().move.needs!.words).toContain('need a passkey or an authenticator app');
    expect(await tab.reply(made.id, 'stop')).toEqual({ ok: true });
    expect(w.row().move).toMatchObject({ state: 'stopped', words: 'Not moved: 99 USDC to your wallet' });
    expect([w.paid.length, w.state.prompts]).toEqual([0, 0]);
  });

  it('stops when it costs more, or less may leave, at the moment it would go, also after a code typed later', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.networkFee = '1.5';
    expect(await tab.send(made)).toMatchObject({
      result: 'refused',
      words: 'The fee is 1.5 USDC now, and you saw 1 USDC. Nothing was sent. Review it again.',
    });
    const seen = await reviewed(tab);
    expect(seen.changed).toEqual(['Fee: 1 USDC before, 1.5 USDC now', 'Arrives: 99 USDC before, 98.5 USDC now']);
    w.state.proof = 'code';
    await tab.send(seen);
    w.state.trading = dec('99')!;
    expect(await tab.reply(seen.id, { code: '123456' })).toMatchObject({ refused: 'next.changed' });
    w.state.networkFee = '2';
    const last = await reviewed(tab, out('50'));
    await tab.send(last);
    w.state.networkFee = null;
    expect(await tab.reply(last.id, { code: '123456' })).toMatchObject({ refused: 'next.changed' });
    expect([w.paid.length, w.state.prompts]).toEqual([0, 0]);
    w.state.networkFee = '2';
    const cheaper = await reviewed(tab, out('50'));
    w.state.networkFee = '1';
    await tab.send(cheaper);
    expect(await tab.reply(cheaper.id, { code: '123456' })).toEqual({ ok: true });
    expect(w.paid).toMatchObject([{ amount: '50', networkFee: '1' }]);
  });

  it('believes a refusal after the signature only when our service says that it never went out', async () => {
    const w = world();
    w.state.submit = 'dearer';
    const tab = w.tab();
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'refused' });
    expect(w.kept()).toMatchObject([{ is: 'over' }]);
    w.state.settle = false;
    expect(await tab.send(await reviewed(tab, out('40')))).toMatchObject({ result: 'unanswered' });
    w.state.settle = true;
    await tab.look();
    expect(w.kept()[0]).toMatchObject({ is: 'over' });
    expect(w.paid).toHaveLength(0);
  });

  // Catches: "it is in trading" about money of which nobody can find out whether it left.
  it('doesn’t say where the money is when it was asked of an exchange we left', async () => {
    const w = world();
    Object.assign(w.state, { submit: 'cut before', isElsewhere: true });
    const tab = w.tab();
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'unanswered' });
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'stopped', now: { where: 'not known', words: 'Its outcome is unknown.' } });
  });

  it('asks our service first whether this wallet may move money, and connects it once when it isn’t', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.allowed = 'protocol.wallet_sanctioned';
    expect(await tab.send(made)).toMatchObject({
      result: 'refused',
      code: 'protocol.wallet_sanctioned',
      words: 'This wallet can’t be used here.',
    });
    expect([w.state.proofs, w.state.prompts, w.kept().length]).toEqual([0, 0, 0]);
    Object.assign(w.state, { allowed: null, connected: false });
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect([w.state.connects, w.paid.length]).toEqual([1, 1]);
  });

  // Catches: a withdrawal that was read on the person's own account leaving the copy in its place, and one of theirs held against what the copy can pay.
  it('takes nothing out of another account than the one it was read on, and counts nothing of that one there', async () => {
    const w = world();
    const tab = w.tab();
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + seconds * 1_000).toISOString() });
    stands('1', 0);
    const before = await reviewed(tab, out('900'));
    stands('2', 1);
    expect(await tab.send(before)).toMatchObject({
      result: 'refused',
      words: 'You switched accounts. Nothing was sent. Review it again.',
    });
    // one of the copy gets no answer, and then the person's own account is back
    [w.state.submit, w.state.settle] = ['cut before', false];
    await tab.send(await reviewed(tab, out('900')));
    w.state.submit = 'open';
    expect(await words(tab, out('800'))).not.toBe('reviewed');
    stands('1', 2);
    expect(await words(tab, out('800'))).toBe('reviewed');
    expect(w.paid).toEqual([]);
  });

  // Catches: a deposit reviewed for one account and paid into the one that took its place in another tab or on another device since.
  it('pays nothing in for an account that no longer stands there, or while nobody can say which one does', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + seconds * 1_000).toISOString() });
    stands('1', 10);
    const before = await reviewed(tab, into());
    // this tab only hears of it because it asks
    w.state.onDeposits = () => stands('2', 11);
    expect(await tab.send(before)).toMatchObject({
      result: 'refused',
      words: 'You switched accounts. Nothing was sent. Review it again.',
    });
    w.state.onDeposits = null;
    const next = await reviewed(tab, into());
    w.state.deposits = false;
    await tab.send(next);
    expect(w.kept().find((one) => one.id === next.id)).toMatchObject({
      is: 'sign',
      why: 'Still reading the exchange. Try again in a moment.',
    });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([0, 0]);
    w.state.deposits = true;
    await tab.reply(next.id, { signature: 'yes' });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([1, 1]);
  });

  // Catches: a payment that doesn’t say which practice account it was confirmed for, or one to a real exchange or from another wallet that is changed.
  it('says in a payment into practice which account it was confirmed for, and changes no other payment', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + seconds * 1_000).toISOString() });
    const plain = transferCalldata(`0x${'22'.repeat(20)}`, 20_000_000n);
    const pays = async () => {
      expect(await tab.send(await reviewed(tab, into('20')))).toMatchObject({ result: 'accepted' });
      const { data } = w.chain.sent.at(-1)!;
      w.credit(w.chain.sent.length - 1);
      await tab.look();
      vi.setSystemTime(Date.now() + 20 * MINUTE);
      return data;
    };
    stands('12', 20);
    // the wallet has it already when another account comes to stand there
    w.state.onWallet = () => stands('13', 21);
    w.state.names = true;
    expect(await pays()).toBe(withDepositAccount(plain, '12'));
    expect(w.kept()[0]).toMatchObject({ account: '12', is: 'left' });
    w.state.onWallet = null;
    // a wallet they brought, and an exchange that doesn't read it
    w.state.ours = false;
    expect(await pays()).toBe(plain);
    [w.state.ours, w.state.names] = [true, false];
    expect(await pays()).toBe(plain);
  });

  it('lets nothing out that was stopped, turned down, old, copied, or can’t be kept', async () => {
    const w = world();
    const tab = w.tab();
    w.state.wallet_ = 'turns down';
    const turned = await reviewed(tab);
    expect(await tab.send(turned)).toMatchObject({
      result: 'refused',
      code: 'next.wallet_rejected',
      words: 'Rejected in your wallet. Nothing was sent.',
    });
    expect(w.row().move).toMatchObject({
      state: 'stopped',
      needs: null,
      problem: 'Rejected in your wallet. Nothing was sent.',
    });
    w.state.wallet_ = 'signs';
    expect(await tab.reply(turned.id, 'go on')).toMatchObject({ refused: 'next.not_here' });
    expect(w.state.prompts).toBe(1);
    expect([...w.prepared.values()]).toMatchObject([{ withdrawn: true }]);
    const made = await reviewed(tab);
    expect(await tab.send({ ...made })).toMatchObject({ code: 'next.not_reviewed' });
    vi.setSystemTime(T0 + 61_000);
    expect(await tab.send(made)).toMatchObject({ code: 'next.review_old' });
    const now = await reviewed(tab);
    w.state.keeps = false;
    expect(await tab.send(now)).toMatchObject({ code: 'next.no_memory' });
    w.state.keeps = true;
    w.text.set(`if.next.money.${OWNER}.broken`, '{');
    expect(await tab.review(out())).toMatchObject({ refused: 'next.no_memory' });
    expect(await tab.send(now)).toMatchObject({ code: 'next.no_memory' });
    expect(w.state.submits).toBe(0);
  });

  it('signs nothing when what goes out can’t be written down any more', async () => {
    const w = world();
    const tab = w.tab();
    w.state.onWallet = () => void (w.state.keeps = false);
    expect(await tab.send(await reviewed(tab))).toMatchObject({ code: 'next.no_memory' });
    expect(w.state.submits).toBe(0);
  });

  it.each([
    ['the exchange has it', 'onSubmit', out()],
    ['the wallet has it', 'onWallet', into()],
  ] as const)('never says that nothing left when the browser stops keeping things while %s', async (_, when, draft) => {
    const w = world({ wallet: '200' });
    const tab = w.tab();
    w.state[when] = () => void (w.state.keeps = false);
    const made = await reviewed(tab, draft);
    const answer = await tab.send(made);
    expect(answer).toMatchObject({ result: 'unanswered', move: made.id });
    expect(await tab.send(made)).toEqual(answer);
    expect(w.paid.length + w.chain.sent.length).toBe(1);
    w.state[when] = null;
    w.state.keeps = true;
    const again = w.tab();
    expect(await again.review(draft)).toMatchObject({ refused: 'next.held' });
    if (when === 'onWallet') w.credit();
    await again.look();
    expect(w.kept()).toMatchObject([{ is: 'left' }]);
    expect(w.paid.length + w.chain.sent.length).toBe(1);
  });

  it('says the same after a code that was typed later', async () => {
    const w = world();
    w.state.proof = 'code';
    const tab = w.tab();
    const made = await reviewed(tab);
    await tab.send(made);
    w.state.onSubmit = () => void (w.state.keeps = false);
    expect(await tab.reply(made.id, { code: '123456' })).toEqual({ ok: true });
    expect([w.paid.length, w.row().move.state]).toEqual([1, 'moving']);
  });

  it.each([
    ['the fee', { networkFee: null }],
    ['what may leave', { limit: false }],
    ['the account', { summary: false }],
    ['the list of what went out before', { list: false }],
  ] as const)('reviews nothing while %s isn’t known', async (_, unknown) => {
    const w = world();
    Object.assign(w.state, unknown);
    const answer = await w.tab().review(out());
    expect(answer).toHaveProperty('refused');
    expect(w.tab().preview(out()).arrives === '0').toBe(false);
  });
});

describe('one confirmation puts money in once', () => {
  it('sends one payment for three presses, to the address that was read, under the number the network expects next', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const made = await reviewed(tab, into());
    expect(made.words).toBe('Move 50 USDC from your wallet to trading. It arrives in about 60 seconds.');
    expect(made.steps[0]).toBe('Your wallet signs and sends it on Base Sepolia. Network fee about 0.000065 ETH, at most 0.000195');
    await Promise.all([tab.send(made), tab.send(made), tab.send(made)]);
    expect(w.chain.sent).toMatchObject([{ units: 50_000_000n, count: 4, to: w.state.door }]);
    expect(w.row()).toMatchObject({ listed: `deposit:${w.chain.sent[0]!.hash}`, move: { state: 'moving' } });
    expect(await words(tab, into('60'))).toBe('Available in your wallet now: 0 USDC.');
    w.credit();
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'arrived', now: { where: 'trading' }, amount: '50', fee: '0', arrives: '50' });
    expect(w.row().move.words).toBe('Moved 50 USDC to trading');
    expect((await reviewed(tab, into('30'))).preview.amount).toBe('30');
  });

  it('times a deposit by its credit, even when the browser checks the network a minute later', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    await tab.send(await reviewed(tab, into()));
    vi.setSystemTime(T0 + 55_000);
    w.credit();
    vi.setSystemTime(T0 + 2 * MINUTE);
    await tab.look();
    const entry = w.kept()[0]!;
    const deposit = w.seen[0]!;
    const credit = T0 + MINUTE;
    const arrival = {
      arrivalId: `84532:${deposit.txHash}:0`,
      kind: 'deposit' as const,
      asset: 'USDC',
      amount: '50',
      arrivedAt: new Date(credit).toISOString(),
    };
    const list = <T>(value: T[]) => ({ value, at: Date.now() });
    const told = (...lists: [Parameters<typeof depositIn>[1], Parameters<typeof depositIn>[2]]) =>
      rowOf(entry, depositIn(entry.tx, ...lists), Date.now()).move;
    expect(entry.endedAt).toBe(T0 + 2 * MINUTE);
    for (const coming of [list([deposit]), LOADING, list([{ ...deposit, status: 'confirming' as const }])]) {
      const move = told(coming, list([{ ...arrival, arrivalId: '84532:0xother:0', arrivedAt: new Date(T0).toISOString() }, arrival]));
      expect(move).toMatchObject({ state: 'arrived', endedAt: credit });
      expect(move.steps.map(({ at }) => at)).toEqual([entry.sentAt, null, credit]);
    }
    for (const came of [LOADING, list([]), list([{ ...arrival, seenOnly: true as const }])]) {
      const move = told(list([deposit]), came);
      expect(move.state).toBe('arrived');
      expect(move.steps.at(-1)).toMatchObject({ state: 'done', at: null });
    }
    const multiple = list([{ ...arrival, arrivalId: `84532:${deposit.txHash}:1`, arrivedAt: new Date(T0).toISOString() }, arrival]);
    expect(told(LOADING, multiple).steps.at(-1)?.at).toBeNull();
    expect(told(list([{ ...deposit, depositRef: arrival.arrivalId }]), multiple).steps.at(-1)?.at).toBe(credit);
    expect(told(list([{ ...deposit, status: 'not_credited' as const }]), list([arrival])).state).toBe('not credited');
  });

  // Catches: "Should arrive in trading, takes longer than usual" on a deposit of two hours ago that the exchange had credited, because the
  // list of deposits on their way couldn't be read or had let go of it (seen on the beta, 25 Dec 2026).
  it('calls a deposit arrived as soon as any list has it, and late only when a list that would know was read', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    await tab.send(await reviewed(tab, into()));
    await tab.look();
    vi.setSystemTime(Date.now() + 120 * MINUTE);
    const entry = w.kept()[0]!;
    const list = <T>(value: T[]) => ({ value, at: Date.now() });
    const unread = { missing: 'unread', why: 'The exchange didn’t answer.' } as const;
    const arrival = (hash: string) => ({
      arrivalId: `84532:${hash}:0`,
      kind: 'deposit' as const,
      asset: 'USDC',
      amount: '50',
      arrivedAt: new Date(T0).toISOString(),
    });
    const told = (...lists: [Parameters<typeof depositIn>[1], Parameters<typeof depositIn>[2]]) =>
      rowOf(entry, depositIn(entry.tx, ...lists), Date.now()).move;
    for (const coming of [unread, LOADING, list([])])
      expect(told(coming, list([arrival(entry.tx!.toUpperCase().replace('0X', '0x'))]))).toMatchObject({
        state: 'arrived',
        late: false,
        now: { words: 'It is in trading.' },
      });
    // Catches: "Deposit arrives +$50.00" for two seconds at every opening of Home, for a deposit that landed days ago (seen on the beta).
    for (const nobody of [unread, LOADING])
      expect(told(nobody, nobody)).toMatchObject({ state: 'moving', late: false, expected: null, unread: true });
    const fresh = rowOf(
      { ...entry, at: Date.now(), sentAt: Date.now(), takes: 60 },
      depositIn(entry.tx, LOADING, LOADING),
      Date.now(),
    ).move;
    expect(fresh).toMatchObject({ state: 'moving' });
    expect(fresh.unread).toBeUndefined();
    // One list alone can't say that it is missing: the other may have it.
    for (const half of [told(list([]), LOADING), told(unread, list([arrival('0xother')]))])
      expect(half).toMatchObject({ late: false, unread: true });
    // both lists were read, and neither has it: that is late
    expect(told(list([]), list([arrival('0xother')]))).toMatchObject({ state: 'moving', late: true });
  });

  // Catches: "no answer" for an hour, or "it is in your wallet", about a payment that stands in a block for everybody to see.
  it.each([
    ['the same one', false, { is: 'left', why: null }],
    ['another one of theirs', true, { is: 'over', ended: 'replaced', why: expect.stringContaining('Replaced by another transaction') }],
  ] as const)('looks up what has the number of a lost one, in a wallet that they brought: %s', async (_what, isOther, then) => {
    const w = world({ wallet: '200' });
    w.state.ours = false;
    w.state.wallet_ = 'lost after';
    const tab = w.tab();
    await tab.send(await reviewed(tab, into()));
    if (isOther) Object.assign(w.chain.sent[0]!, { units: 1n, data: `${w.chain.sent[0]!.data}00` });
    await tab.look();
    expect(w.kept()).toMatchObject([then]);
    if (isOther) expect(rowOf(w.kept()[0]!, {}, Date.now()).move.now).toMatchObject({ where: 'not known' });
  });

  it('holds a second one back until the first is found, or the network knows of none after ten minutes', async () => {
    const w = world({ wallet: '200' });
    // One that they brought: only what the network shows can tell.
    w.state.ours = false;
    Object.assign(w.state, { wallet_: 'lost after', keepsBlocks: false });
    const tab = w.tab();
    expect(await tab.send(await reviewed(tab, into()))).toMatchObject({ result: 'unanswered' });
    const again = w.tab();
    expect(await again.review(into())).toMatchObject({ refused: 'next.held' });
    vi.setSystemTime(T0 + 11 * MINUTE);
    await again.look();
    expect(w.kept()).toMatchObject([{ is: 'asking' }]);
    w.credit();
    await again.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: w.chain.sent[0]!.hash }]);

    w.state.wallet_ = 'lost before';
    await again.send(await reviewed(again, into('20')));
    await again.look();
    expect(w.kept()[0]).toMatchObject({ is: 'asking' });
    vi.setSystemTime(T0 + 22 * MINUTE);
    await again.look();
    expect(w.kept()[0]).toMatchObject({ is: 'over', doubt: true });
    // the wallet may still hold the question, so the same amount is asked about first
    expect((await reviewed(again, into('20'))).must).toHaveLength(1);
    expect(w.chain.sent).toHaveLength(1);
  });

  // Catches: "on its way" for good about one that the network forgot, and "only one of the two can go through" where both can.
  it.each([
    ['the wallet’s next number', 0, 'only one of the two can go through'],
    ['a number behind another one', 1, 'don’t send it again'],
  ])('says of one that the network forgot that nobody knows, and what can be done, under %s', async (_what, before, words) => {
    const w = world({ wallet: '200' });
    const tab = w.tab();
    expect(await tab.send(await reviewed(tab, into()))).toMatchObject({ result: 'accepted' });
    const { hash } = w.chain.sent[0]!;
    const { count } = w.kept()[0]!;
    const until = T0 + 5 * MINUTE;
    w.became.mockResolvedValue({ is: 'waits', hash, words: null, again: true, until });
    vi.setSystemTime(until - 1);
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: hash }]);
    w.chain.count = count! - before;
    vi.setSystemTime(until);
    for (const _ of [1, 2]) {
      await tab.look();
      expect(w.row().move).toMatchObject({ state: 'asking', now: { where: 'not known' }, problem: expect.stringContaining(words) });
      vi.setSystemTime(Date.now() + MINUTE);
    }
    // It comes back, and then it is on its way as before.
    w.became.mockResolvedValue({ is: 'waits', hash, words: null, nonce: count! });
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'left', tx: hash, why: null }]);
  });

  it('asks for a deposit that nobody has seen for an hour, and no longer holds it back', async () => {
    const w = world({ wallet: '200' });
    Object.assign(w.state, { wallet_: 'lost after', tells: false });
    const tab = w.tab();
    await tab.send(await reviewed(tab, into()));
    vi.setSystemTime(T0 + 61 * MINUTE);
    await tab.look();
    expect(w.kept()).toMatchObject([{ is: 'asking' }]);
    expect((await reviewed(tab, into())).must).toMatchObject([{ id: 'again', words: 'Once more: 50 USDC got no answer 61 minutes ago.' }]);
  });

  it('stops when the exchange takes it at another address, or the network got twice as dear', async () => {
    const w = world({ wallet: '80' });
    const tab = w.tab();
    const made = await reviewed(tab, into());
    w.state.door = `0x${'33'.repeat(20)}`;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', words: expect.stringContaining('deposit address has changed') });
    const next = await reviewed(tab, into());
    w.state.gasPrice = 3n * 10n ** 9n;
    expect(await tab.send(next)).toMatchObject({ result: 'refused', words: expect.stringContaining('fee went up') });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([0, 0]);
  });

  it('says that the network turned it down, and where the money is', async () => {
    const w = world({ wallet: '80' });
    w.state.reverts = true;
    // Its block can still be replaced by one where it goes through.
    w.state.block = 3;
    const tab = w.tab();
    await tab.send(await reviewed(tab, into()));
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'moving' });
    w.state.block = 4;
    await tab.look();
    expect(w.row().move).toMatchObject({ state: 'came back', now: { where: 'wallet' } });
  });

  // Catches: rejecting a wallet prompt returning `accepted` with the move stuck in `sign`, immediately re-prompting the wallet or leaving `handed` set.
  // The second: an app without passkeys sends them to their browser. Left waiting here, the same payment could go out once more.
  it.each([
    ['turns down', 'next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.'],
    ['no passkeys', 'wallet.no_passkeys', CONFIRM_IN_BROWSER],
  ] as const)('refuses and stops a deposit once when the wallet says "%s", without re-prompting', async (says, code, words) => {
    const w = world({ wallet: '80' });
    w.state.wallet_ = says;
    const tab = w.tab();
    const made = await reviewed(tab, into());
    const answer = await tab.send(made);
    expect(answer).toEqual({
      result: 'refused',
      code,
      words,
    });
    expect(w.row().move).toMatchObject({
      state: 'stopped',
      needs: null,
      problem: words,
    });
    expect(await tab.send(made)).toEqual(answer);
    expect(await tab.reply(made.id, { signature: 'yes' })).toMatchObject({ refused: 'next.not_here' });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([1, 0]);

    // An explicit fresh review succeeds cleanly once the user signs.
    w.state.wallet_ = 'signs';
    expect(await tab.send(await reviewed(tab, into()))).toMatchObject({ result: 'accepted' });
    expect([w.state.prompts, w.chain.sent.length]).toEqual([2, 1]);

    // Storage failing after the wallet already refused never marks the move unanswered (`handed` is cleared).
    const w2 = world({ wallet: '80' });
    w2.state.wallet_ = says;
    const tab2 = w2.tab();
    const next = await reviewed(tab2, into());
    w2.state.onWallet = () => void (w2.state.keeps = false);
    expect(await tab2.send(next)).toMatchObject({ result: 'refused', code: 'next.no_memory' });
    expect([w2.state.prompts, w2.chain.sent.length]).toEqual([1, 0]);
  });

  it.each([
    ['less than the exchange credits', {}, '4.99', 'Minimum 5 USDC. Less is not credited and not returned.'],
    ['more than the wallet holds', {}, '80.000001', 'Available in your wallet now: 80 USDC.'],
    ['a finer amount than there is', {}, '10.0000001', 'Enter up to 6 decimal places for USDC.'],
    [
      'a move without anything to pay the network',
      { gas: 0n },
      '50',
      'Your wallet needs some ETH on Base Sepolia first for the network fee.',
    ],
    [
      'a fee the network doesn’t say',
      { gasPrice: null },
      '50',
      'Network fee unavailable right now. Nothing was sent. Try again in a moment.',
    ],
    ['a wallet nobody can read', { node: false }, '50', 'The connection was cut.'],
  ])('refuses %s', async (_, broken, amount, said) => {
    const w = world({ wallet: '80' });
    Object.assign(w.state, broken);
    expect(await words(w.tab(), into(amount))).toBe(said);
  });
});

// Catches: "Switch it to Base Sepolia" to a wallet that was on Base Sepolia and only didn't answer (the beta, 25 Dec 2026).
// Catches: money that leaves because of a yes in MetaMask to a question that somebody had gone back from.
describe('somebody goes back while the wallet they brought still asks', () => {
  const leaves = (w: World) => (w.state.onWallet = leaveAsked);
  it.each([
    ['to their wallet', out()],
    ['to somebody else', toFriend('trading')],
  ])('nothing leaves trading %s, and pressed again it goes once', async (_what, draft) => {
    const w = world();
    w.state.asksWho = false;
    const tab = w.broughtTab();
    leaves(w);
    expect(await tab.send(await reviewed(tab, draft), KNOWS)).toMatchObject({ result: 'refused', code: 'next.left' });
    expect([w.state.prompts, w.state.submits, w.paid.length, w.kept()[0]!.is]).toEqual([1, 0, 0, 'over']);
    // Taken back at our service as well, so no other page can still hand it in.
    expect([...w.prepared.values()][0]?.withdrawn).toBe(true);
    w.state.onWallet = null;
    expect(await tab.send(await reviewed(tab, draft), KNOWS)).toMatchObject({ result: 'accepted' });
    expect([w.state.submits, w.paid.length]).toEqual([1, 1]);
  });
  it('what the wallet had signed before that goes on', async () => {
    const w = world();
    w.state.asksWho = false;
    w.state.onSubmit = leaveAsked;
    const tab = w.broughtTab();
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'accepted' });
    expect(w.paid).toHaveLength(1);
  });
  // Catches: a withdrawal that leaves by a late yes, because the wallet asked after the code and not in the review.
  it('the same after the six-digit code, and where it is signed on its own page', async () => {
    const w = world();
    w.state.proof = 'code';
    const tab = w.broughtTab(),
      begins = async () => {
        await tab.send(await reviewed(tab));
        return w.kept().find((one) => one.is === 'confirm')!.id;
      };
    const first = await begins();
    leaves(w);
    expect(await tab.reply(first, { code: '123456' })).toMatchObject({ refused: 'next.left' });
    expect([w.state.prompts, w.state.submits, w.paid.length]).toEqual([1, 0, 0]);
    expect(w.kept().find((one) => one.id === first)!.is).toBe('over');
    w.state.onWallet = null;
    expect(await tab.reply(await begins(), { code: '123456' })).toEqual({ ok: true });
    expect([w.state.submits, w.paid.length]).toEqual([1, 1]);
  });
  it('over Circle neither the permission nor the payment after it counts', async () => {
    const w = world({ wallet: '100' });
    w.state.circle = '0.2';
    w.state.onPermit = leaveAsked;
    const tab = w.broughtTab();
    expect(await tab.send(await reviewed(tab, into('50')))).toMatchObject({ result: 'refused', code: 'next.left' });
    expect([w.state.prompts, w.chain.sent, w.kept()[0]!.is]).toEqual([1, [], 'over']);
    w.state.onPermit = null;
    expect(await tab.send(await reviewed(tab, into('50')))).toMatchObject({ result: 'accepted' });
    expect([w.chain.sent.length, w.state.wallet]).toEqual([1, dec('50')]);
  });
});

describe('money goes in over Circle', () => {
  const over = (start = '100') => {
    const w = world({ wallet: start });
    w.state.circle = '0.2';
    return w;
  };
  it('is signed for once and sent once, and the review says what arrives', async () => {
    const w = over();
    const tab = w.tab();
    const made = await reviewed(tab, into('50'));
    expect(made.words).toBe('Move 50 USDC from your wallet to trading. 49.8 USDC arrives in about 60 seconds.');
    expect(made.preview).toMatchObject({ amount: '50', fee: '0.2', arrives: '49.8', gas: { asset: 'ETH', amount: '0.0002' } });
    expect(w.permits).toEqual([]);
    await Promise.all([tab.send(made), tab.send(made)]);
    expect(w.permits).toMatchObject([{ primaryType: 'ReceiveWithAuthorization', message: { to: w.state.door, value: '50000000' } }]);
    expect(w.chain.sent).toMatchObject([{ units: 50_000_000n, to: w.state.door, failed: false }]);
    expect(w.chain.sent[0]!.data).toContain(OWNER.slice(2));
    expect(w.state.wallet).toBe(dec('50'));
  });

  // Catches: the same money taken twice after a lost answer, a wallet that failed in between, or a permission that ran out meanwhile.
  it('takes the money once, whatever gets lost between the two signatures and after them', async () => {
    const w = over();
    const tab = w.tab();
    const made = await reviewed(tab, into('50'));
    w.state.onWallet = () => {
      w.chain.count += 1;
    };
    // another payment took the number between the two: the wallet sends nothing
    await tab.send(made);
    w.state.onWallet = null;
    expect([w.chain.sent, w.kept()[0]!.is]).toEqual([[], 'sign']);
    // the page comes back after the permission ran out
    vi.setSystemTime(T0 + 55 * MINUTE);
    w.state.wallet_ = 'lost after';
    const next = w.tab();
    await next.reply(made.id, 'go on');
    expect(w.permits).toHaveLength(2);
    expect(w.permits[1]!.message.nonce).toBe(w.permits[0]!.message.nonce);
    await next.look();
    expect(w.chain.sent).toHaveLength(1);
    expect(w.kept()[0]).toMatchObject({ is: 'left', tx: w.chain.sent[0]!.hash });
    expect(w.state.wallet).toBe(dec('50'));
  });

  it('asks for no signature where too little would arrive, or Circle keeps more by now', async () => {
    const w = over();
    const tab = w.tab();
    expect(await words(tab, into('4'))).toContain('Minimum 5 USDC');
    const made = await reviewed(tab, into('50'));
    w.state.circle = '0.3';
    expect(await tab.send(made)).toMatchObject({
      result: 'refused',
      words: 'Circle keeps 0.3 USDC now. Nothing was sent. Review it again.',
    });
    expect([w.permits, w.chain.sent]).toEqual([[], []]);
  });

  it('a wallet that turns the first signature down has let nothing go', async () => {
    const w = over();
    const tab = w.tab();
    const made = await reviewed(tab, into('50'));
    w.state.wallet_ = 'turns down';
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
    expect([w.chain.sent, w.row().move.state]).toEqual([[], 'stopped']);
  });
});

it('asks to switch the network only of a wallet that is on another one, and offers what couldn’t be read again', async () => {
  const w = world({ wallet: '80' });
  w.state.away = 'silent';
  const silent = await w.tab().review(into());
  expect(silent).toMatchObject({ refused: 'next.unread', again: true });
  expect(JSON.stringify(silent)).not.toMatch(/switch/i);
  w.state.away = 'switched';
  const other = await w.tab().review(into());
  expect(other).not.toHaveProperty('again');
  expect(JSON.stringify(other)).toMatch(/switch/i);
});

it('tells a withdrawal as arrived only once the wallet shows it', async () => {
  const w = world();
  const tab = w.tab();
  const made = await tab.review(out('100'));
  if ('refused' in made) throw new Error(made.words);
  await tab.send(made);
  const entry = { ...w.kept()[0]!, endedAt: Date.now() };
  const told = (flying: boolean) => rowOf(entry, { flying }, Date.now()).move;
  expect(told(true)).toMatchObject({ state: 'moving', endedAt: null, late: false, now: { where: 'on its way' } });
  expect(told(true).steps.at(-1)).toMatchObject({ words: expect.stringContaining('It arrives'), state: 'now' });
  expect(told(false)).toMatchObject({ state: 'arrived', now: { where: 'wallet' } });
});

it('tells what goes to their own protected money as money that changes its place', async () => {
  const w = world({ wallet: '80' });
  const tab = w.tab();
  const made = await tab.review({ do: 'send', asset: 'USDC', amount: '5', from: 'wallet', to: FRIEND });
  if ('refused' in made) throw new Error(made.words);
  await tab.send(made, { lastFour: FRIEND.slice(-4), accept: made.must.flatMap((one) => (one.must === 'accept' ? [one.id] : [])) });
  const entry = { ...w.kept()[0]!, is: 'left' as const, endedAt: Date.now() };
  expect(rowOf(entry, {}, Date.now()).move).toMatchObject({
    kind: 'send',
    words: expect.stringMatching(/^Sent /),
    to: { where: 'somebody' },
  });
  const own = rowOf(entry, { behind: true }, Date.now()).move;
  expect(own).toMatchObject({ kind: 'move', to: { where: 'protected' }, now: { where: 'protected', words: 'It is in protected money.' } });
  expect(own.words).toMatch(/^Moved 5 USDC to protected money/);
  expect(own.to).not.toHaveProperty('address');
  expect(own.steps.at(-1)!.words).toMatch(/^It arrived in protected money/);
});

describe('what can’t go this way says so in one sentence', () => {
  it.each([
    [{ do: 'send', asset: 'USDC', amount: '5', from: 'spending', to: FRIEND }, 'Money in Spending can’t be sent to somebody from here.'],
    [{ do: 'move', asset: 'ETH', amount: '5', from: 'wallet', to: 'spending' }, 'Only USDC can move between your wallet and Spending.'],
    [{ do: 'move', asset: 'ETH', amount: '5', from: 'wallet', to: 'trading' }, 'Only USDC can move between your wallet and trading.'],
  ] satisfies [MoneyDraft, string][])('%o', async (draft, said) => {
    const tab = world({ wallet: '80' }).tab();
    expect(tab.preview(draft).problems).toMatchObject([{ weight: 'stops', words: said }]);
    expect(await words(tab, draft)).toBe(said);
  });

  it('lets no play money out and no real money into play', async () => {
    const w = world({ wallet: '80' });
    w.state.practice = true;
    for (const draft of [out(), into()]) {
      expect(w.tab().preview(draft).problems[0]!.words).toContain('isn’t real money');
      expect(await w.tab().review(draft)).toMatchObject({ refused: 'next.practice' });
    }
  });

  it('moves play money like any other where the practice exchange has a TEST network', async () => {
    const w = world({ wallet: '80' });
    [w.state.practice, w.state.takesIn] = [true, true];
    for (const draft of [out(), into()]) expect(await words(w.tab(), draft)).toBe('reviewed');
  });

  // Catches: a review that says isolated trades may be closed sooner, when what leaves doesn't touch the margin of any of them.
  it('warns that open positions keep less behind them only where they share the money', async () => {
    const [own, shared] = [{ marginMode: 'isolated', size: '1' } as const, { marginMode: 'cross', size: '1' } as const];
    const sooner = { weight: 'warns', words: expect.stringContaining('can be liquidated sooner') };
    const w = world({ spending: '1' });
    w.state.margin = '40';
    w.state.outOn = 84_532;
    const intoSpending = { ...out(), to: 'spending' } as MoneyDraft;
    for (const draft of [out(), intoSpending, toFriend('trading')])
      for (const [trades, said] of [
        [[own, own], false],
        [[own, shared], true],
        // nobody knows how they are held
        [null, true],
      ] as const) {
        w.state.trades = trades && [...trades];
        const views = [w.tab().preview(draft), (await reviewed(w.tab(), draft)).preview];
        for (const { problems } of views)
          if (said) expect(problems).toContainEqual(expect.objectContaining(sooner));
          else expect(problems).not.toContainEqual(expect.objectContaining(sooner));
      }
  });
});

/** The same numbers every time, so that a failure can be run again. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

describe('whatever goes wrong, and however often somebody presses', () => {
  const total = (w: World, landed: bigint) => add(add(w.state.trading, w.state.wallet), landed);

  it.each(Array.from({ length: 40 }, (_, i) => i + 1))(
    'money is never lost, made, or sent without its own confirmation (%i)',
    async (seed) => {
      const roll = dice(seed * 7919);
      const pick = <T>(of: readonly T[]): T => of[Math.floor(roll() * of.length)]!;
      const w = world({ trading: '500.123456', wallet: '300.654321' });
      const start = total(w, ZERO);
      let tabs = [w.tab(), w.tab()];
      const confirmed = new Map<string, { amount: string; fee: string; kind: 'out' | 'in' }>();
      for (let turn = 0; turn < 25; turn += 1) {
        Object.assign(w.state, {
          submit: pick(['open', 'open', 'cut before', 'cut after', 'dearer']),
          wallet_: pick(['signs', 'signs', 'turns down', 'lost after', 'lost before']),
          networkFee: pick(['1', '1', '1.5', null]),
          beside: pick([null, null, '0.4']),
          list: roll() > 0.2,
          settle: roll() > 0.2,
          deposits: roll() > 0.2,
          approvalGood: roll() > 0.1,
        });
        const tab = pick(tabs);
        const draft = pick([out, into])(pick(['10', '25.5', '0.3', '77.777777', 'all']));
        const made = await tab.review(draft);
        if (!('refused' in made)) {
          // the figures of a review always add up
          expect(str(add(dec(made.preview.arrives)!, dec(made.preview.fee)!))).toBe(made.preview.amount);
          // something may change between reading and pressing
          if (roll() < 0.3) w.state.networkFee = pick(['1', '2', null]);
          const given = roll() < 0.7 ? { accept: ['again'] } : {};
          const answers = await Promise.all([tab.send(made, given), tab.send(made, given), pick(tabs).send(made, given)]);
          if (answers.some((one) => one.result !== 'refused'))
            confirmed.set(made.id, { amount: made.preview.amount!, fee: made.preview.fee!, kind: draft.from === 'trading' ? 'out' : 'in' });
        }
        for (const one of w.kept())
          if (one.is === 'confirm' || one.is === 'sign') await pick(tabs).reply(one.id, pick(['go on', 'go on', 'stop'] as const));
        if (roll() < 0.3) tabs = [w.tab(), w.tab()];
        vi.setSystemTime(Date.now() + pick([5_000, 70_000, 11 * MINUTE]));
        await pick(tabs).look();

        expect(new Set(w.paid.map((one) => one.key)).size).toBe(w.paid.length);
        for (const one of w.paid) {
          const own = w.kept().find((each) => each.key === one.key)!;
          const asked = confirmed.get(own.id)!;
          const left = add(dec(one.amount)!, dec(one.beside)!);
          // no more leaves, and no less lands, than the person read
          expect(left <= dec(asked.amount)!).toBe(true);
          expect(sub(dec(one.amount)!, dec(one.networkFee)!) >= sub(dec(asked.amount)!, dec(asked.fee)!)).toBe(true);
        }
        for (const kind of ['out', 'in'] as const) {
          const sent = kind === 'out' ? w.paid.length : w.chain.sent.length;
          expect(sent).toBeLessThanOrEqual([...confirmed.values()].filter((one) => one.kind === kind).length);
        }
        const away = w.paid.reduce((sum, one) => add(sum, add(dec(one.amount)!, dec(one.beside)!)), ZERO);
        const coming = w.chain.sent.reduce((sum, one) => add(sum, one.units * 10n ** 12n), ZERO);
        expect(total(w, add(away, coming))).toBe(start);
      }
    },
  );
});
