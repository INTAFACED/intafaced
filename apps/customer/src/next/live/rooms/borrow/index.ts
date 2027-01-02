/** Borrowing on coins a person keeps, joined to the exchange. Every sum here is the exchange's own; the wallet signs only what the person read. */
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { VenueLoan } from '@intafaced/contracts/trade-venue-door';
import { add, dec, str, times, ZERO } from '../../../../data/decimal';
import { CENT } from '../../../base/cents.ts';
import { createVenueActions, noOrders, venueApi, type Acting, type ActionResult } from '../../../../features/trade/plain';
import type { ApiResult } from '../../../../shared/api';
import type { Refused } from '../../../plug';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow';
import { cell } from '../../cell';
import { said } from '../../orders/words';
import { press } from '../../pay/asked';
import { live, LOADING, map, type Answer } from '../../store';
import type { RoomDeps } from '../index';
import { isAsked, openOf, type Asked, type Open } from './asked';
import { lastSold } from './sold';

type Loan = { readonly value: VenueLoan };

const LOOKS_MS = 10_000,
  /** How often it asks what became of something nobody answered, and how long somebody waits for that on this page. */
  SETTLES_MS = [500, 1_500, 3_000, 5_000];
const no = (refused: string, words: string): Refused => ({ refused, words });
export const AWAY = 'This can’t be read right now. We’ll keep checking.';
const NOTHING = 'Nothing changed.';
const UNSURE = no('next.loan_unsure', 'Request unconfirmed. We’ll keep checking, and nothing is done twice.');
const CHANGED = no('next.loan_changed', `Your loan changed after you opened this. Review it again. ${NOTHING}`);
const LEFT = no('next.left', `You went back before it was signed. ${NOTHING}`);
const DIFFERS = no('next.not_what_was_asked', 'The request doesn’t match what you reviewed. Nothing was signed.');

export function createBorrow(
  deps: Pick<
    RoomDeps,
    'api' | 'userId' | 'address' | 'brought' | 'read' | 'again' | 'alone' | 'moved' | 'acting' | 'mayLeave' | 'loanToPay' | 'apart'
  > & {
    readonly box?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    readonly wait?: (ms: number) => Promise<void>;
  },
): BorrowPart {
  const { api, userId, address, read, again, alone, moved } = deps,
    box = deps.box ?? localStorage,
    wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const keyOf = (owner: string): string => `next-loan:${owner}`,
    ask = (owner: string, signal?: AbortSignal): Promise<ApiResult<Loan>> => venueApi(api()).loan(owner, signal),
    loanOf = (owner: string) => read(keyOf(owner), (signal) => ask(owner, signal), LOOKS_MS);
  const whose = (): string => `${userId.read() ?? ''} ${address.read() ?? ''}`;

  // ---- what was signed and isn't answered
  const boxOf = (owner: string): string => `loan-open:${owner}`;
  function kept(owner: string | null): Open | null {
    if (owner === null) return null;
    try {
      const raw = box.getItem(boxOf(owner));
      return raw === null ? null : openOf(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  const said_ = cell<{ readonly owner: string; readonly open: Open | null } | null>({ is: 'known', value: null, at: 0 });
  const note = (owner: string, open: Open | null): boolean => {
    try {
      if (open) box.setItem(boxOf(owner), JSON.stringify(open));
      else box.removeItem(boxOf(owner));
    } catch {
      if (open) return false;
    }
    said_.set({ is: 'known', value: { owner, open }, at: Date.now() });
    return true;
  };
  const openNow = (): Open | null => {
    const owner = address.read(),
      now = said_.read();
    return 'value' in now && now.value && now.value.owner === owner ? now.value.open : kept(owner);
  };

  /** What became of it, by the book of our service, which asks the exchange. Null: it is done. */
  async function settle(owner: string, open: Open, why: Refused | null = null): Promise<Refused | null> {
    for (const ms of SETTLES_MS) {
      const now = await api().call(VENUE_ACTION_SETTLE, { actionKey: open.key });
      const state = now.ok ? now.data.state : now.code === 'trade.venue_action_unknown' ? 'never_sent' : 'waiting';
      if (state === 'accepted') {
        note(owner, null);
        return null;
      }
      if (state === 'refused' || state === 'never_sent' || state === 'lapsed') {
        note(owner, null);
        return why ?? no('next.loan_not_done', `Request failed. ${NOTHING}`);
      }
      await wait(ms);
    }
    return UNSURE;
  }

  async function after(owner: string, open: Open, result: ActionResult): Promise<Refused | null> {
    if (result.kind === 'outcome') {
      note(owner, null);
      return result.outcome.accepted ? null : no(result.outcome.refusal.code, said(result.outcome.refusal.detail, NOTHING));
    }
    if (result.kind === 'unknown') return settle(owner, open);
    if (result.kind === 'rejected') return settle(owner, open, no('next.wallet_rejected', `You declined in your wallet. ${NOTHING}`));
    if (result.kind === 'waiting') return no('next.wallet_waiting', `Another request is still open in your wallet. ${NOTHING}`);
    // Only the book of our service proves that something signed never went out. Asking also takes it back for good.
    const code = ('code' in result && result.code) || 'next.refused';
    return settle(owner, open, code === DIFFERS.refused ? DIFFERS : no(code, said(result.message, NOTHING)));
  }

  /** `changes`: of the loan that stood there when they pressed. */
  const does = (changes: number, make: (key: string, loan: Loan['value']) => Asked | Refused): Promise<Refused | null> =>
    press(deps, ({ left }) => doing(changes, make, left));
  /** `left`: aborted once they went back. A yes in the wallet after that borrows and repays nothing. */
  async function doing(
    changes: number,
    make: (key: string, loan: Loan['value']) => Asked | Refused,
    left: AbortSignal | undefined,
  ): Promise<Refused | null> {
    const [user, owner, who] = [userId.read(), address.read(), whose()];
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (owner === null) return no('next.no_wallet', 'Open your wallet first to sign.');
    const done = await alone(owner, async (): Promise<Refused | null> => {
      const before = kept(owner);
      if (before) {
        const why = await settle(owner, before);
        if (why === null) return no('next.loan_done_before', 'Your last request went through. Review it before you start another.');
        if (kept(owner)) return why;
      }
      // Asked anew right before it is signed, so that it is about what is there now.
      const loan = await ask(owner);
      if (!loan.ok) return no('next.loan_unread', AWAY);
      // Another tab or another device was quicker. The exchange says no to that too, so it holds between here and there as well.
      if (loan.data.value.changes !== changes) return CHANGED;
      const intent = make(`loan:${crypto.randomUUID()}`, loan.data.value);
      if ('refused' in intent) return intent;
      if (left?.aborted) return LEFT;
      const open: Open = { does: intent.kind, amount: intent.amount, key: intent.moveKey };
      const actions = createVenueActions(() => {
        const me: Acting = deps.acting();
        return {
          ...me,
          connect: (at) => me.connect(at, left),
          owner: whose() === who && me.owner?.toLowerCase() === owner ? me.owner : null,
          sign: async (request) => {
            if (whose() !== who || request.kind !== 'typedData' || !isAsked(request.typedData, intent, owner))
              return { status: 'failed', reason: 'invalid_request', message: DIFFERS.words };
            // Written down before anybody signs. A browser that can't keep it could do it twice.
            if (!note(owner, open))
              return { status: 'failed', reason: 'invalid_request', message: `This browser can’t keep what it sends. ${NOTHING}` };
            const said = await me.sign(request, left);
            return left?.aborted ? { status: 'rejected' } : said;
          },
        };
      }, noOrders('Only a loan leaves from here.'));
      const came = await actions.run(intent);
      // Our service is asked about this one too, and that takes it back there for good.
      return left?.aborted && came.kind === 'rejected' ? settle(owner, open, LEFT) : after(owner, open, came);
    });
    again(keyOf(owner));
    moved();
    return done ? done.done : no('next.elsewhere', 'Your wallet has an open request in another tab. Finish it first.');
  }

  // A loan that was made elsewhere, or whose answer got lost, changes the count as well.
  let stood: { readonly owner: string; readonly changes: number; readonly since: number } | null = null;
  const since = (owner: string, changes: number, at: number): number => {
    if (stood?.owner !== owner || stood.changes !== changes) stood = { owner, changes, since: at };
    return stood.since;
  };

  return {
    owner: userId,
    now: live(
      (get) => `${get(userId) ?? ''} ${get(address) ?? ''}`,
      (get): Answer<BorrowNow> => {
        if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see your loan.', over: true };
        const owner = get(address);
        if (owner === null) return { missing: 'unread', why: 'Open your wallet to see your loan.' };
        const [one, mayLeave] = [get(loanOf(owner)), get(deps.mayLeave)];
        if (!one.data) return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
        const { asset, owed, charged, changes, yearly, most, least, coins, sells } = one.data.value;
        return {
          value: {
            asset,
            owed,
            cost: charged,
            changes,
            since: since(owner, changes, one.at),
            yearly,
            most,
            least,
            coins: coins.map((c) => ({
              coin: c.asset,
              free: c.free,
              behind: c.pledged,
              price: c.price,
              room: c.room,
              soldBelow: c.soldBelow,
              sellsAt: c.sellsAt,
            })),
            sells,
            mayLeave,
          },
          at: one.at,
          ...(one.failure ? { late: true } : {}),
        };
      },
    ),
    sold: live(
      () => whose(),
      (get) => map(deps.apart(get), (moves) => lastSold(moves, Date.now())),
    ),
    open: {
      read: () => {
        const now = openNow();
        return (
          now && (seenOpen?.key === now.key ? seenOpen.is : (seenOpen = { key: now.key, is: { does: now.does, amount: now.amount } }).is)
        );
      },
      watch: (tell) => {
        const stops = [said_.watch(tell), address.watch(tell)];
        return () => stops.forEach((stop) => stop());
      },
    },
    toPay: { most: deps.loanToPay, set: (most) => deps.loanToPay.set(most) },
    borrow: ({ amount, coin, behind, changes }) =>
      does(changes, (moveKey, loan) => ({
        kind: 'borrow',
        asset: loan.asset,
        amount,
        behind: { asset: coin, amount: behind },
        moveKey,
        changes,
      })),
    repay: ({ amount: wanted, changes }) =>
      does(changes, (moveKey, loan) => {
        const owed = dec(loan.owed) ?? ZERO;
        if (owed === ZERO) return no('next.loan_none', 'Your loan is fully repaid.');
        // An hour may be over until it is signed. The exchange never takes more than is owed.
        const amount = wanted === 'all' ? str(toMicro(add(owed, add(times(owed, dec('0.001')!), CENT)))) : wanted;
        return { kind: 'repay', asset: loan.asset, amount, moveKey, changes };
      }),
  };
}
let seenOpen: { readonly key: string; readonly is: Pick<Open, 'does' | 'amount'> } | null = null;
const toMicro = (value: NonNullable<ReturnType<typeof dec>>): NonNullable<ReturnType<typeof dec>> => {
  const [whole = '0', parts = ''] = str(value).split('.');
  return dec(`${whole}.${parts.slice(0, 6) || '0'}`)!;
};
