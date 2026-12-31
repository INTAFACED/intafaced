/** Borrowing on coins a person keeps, joined to the exchange. Every sum here is the exchange's own; the wallet signs only what the person read. */
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import { venueLoanSchema } from '@intafaced/contracts/trade-venue-door';
import { z } from 'zod';
import { add, dec, str, times, ZERO } from '../../../../data/decimal';
import type { VenueIntent } from '../../../../features/trade/venue-api';
import { createVenueActions, noOrders, type Acting, type ActionResult } from '../../../../features/trade/plain';
import type { ApiResult } from '../../../../shared/api';
import type { Refused } from '../../../plug';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow';
import { cell } from '../../cell';
import { said } from '../../orders/words';
import { live, LOADING, type Answer } from '../../store';
import type { RoomDeps } from '../index';

type Asked = Extract<VenueIntent, { kind: 'borrow' | 'repay' }>;
const loanSchema = z.object({ value: venueLoanSchema, asOf: z.string() }).passthrough();
type Loan = z.infer<typeof loanSchema>;

const LOOKS_MS = 10_000,
  /** How often it asks what became of something nobody answered, and how long somebody waits for that on this page. */
  SETTLES_MS = [500, 1_500, 3_000, 5_000];
const no = (refused: string, words: string): Refused => ({ refused, words });
export const AWAY = 'This can’t be read right now. We keep trying.';
const NOTHING = 'Nothing changed.';
const UNSURE = no('next.loan_unsure', 'The exchange hasn’t said yet whether that worked. We keep asking, and nothing is done twice.');
const DIFFERS = no('next.not_what_was_asked', 'Your wallet was handed something else than you read here. Nothing was signed.');

/** What was signed and has no answer. It outlives the page, so the same wish is never made a second time under another name. */
const keptSchema = z.object({ does: z.enum(['borrow', 'repay']), amount: z.string(), key: z.string() });
type Open = z.infer<typeof keptSchema>;

const same = (a: unknown, b: string): boolean => typeof a === 'string' && dec(a) !== null && dec(a) === dec(b);
const actionSchema = z.object({
  message: z.object({ owner: z.string(), subAccount: z.literal(''), kind: z.string(), payload: z.string() }),
});
const payloadSchema = z.object({
  kind: z.string(),
  asset: z.string(),
  amount: z.string(),
  behind: z.object({ asset: z.string(), most: z.string() }).optional(),
  moveKey: z.string(),
});
/** Whether the words the wallet is handed are the ones the person read. A service of ours that is wrong, or taken over, gets no signature. */
export function isAsked(typedData: unknown, intent: Asked, owner: string): boolean {
  const action = actionSchema.safeParse(typedData);
  if (!action.success) return false;
  const { message } = action.data;
  let raw: unknown;
  try {
    raw = JSON.parse(message.payload);
  } catch {
    return false;
  }
  const payload = payloadSchema.safeParse(raw);
  if (!payload.success) return false;
  const { kind, asset, amount, behind, moveKey } = payload.data;
  return (
    message.owner.toLowerCase() === owner.toLowerCase() &&
    message.kind === intent.kind &&
    kind === intent.kind &&
    asset === intent.asset &&
    same(amount, intent.amount) &&
    moveKey === intent.moveKey &&
    (intent.kind === 'borrow' ? behind?.asset === intent.behind.asset && same(behind.most, intent.behind.most) : behind === undefined)
  );
}

export function createBorrow(
  deps: Pick<RoomDeps, 'api' | 'userId' | 'address' | 'read' | 'again' | 'alone' | 'moved' | 'acting' | 'ready'> & {
    readonly box?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    readonly wait?: (ms: number) => Promise<void>;
  },
): BorrowPart {
  const { api, userId, address, read, again, alone, moved } = deps,
    box = deps.box ?? localStorage,
    wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const keyOf = (owner: string): string => `next-loan:${owner}`,
    ask = (owner: string, signal?: AbortSignal): Promise<ApiResult<Loan>> =>
      api().rest('/venue/loan', loanSchema, { query: { owner }, ...(signal ? { signal } : {}) }),
    loanOf = (owner: string) => read(keyOf(owner), (signal) => ask(owner, signal), LOOKS_MS);
  const whose = (): string => `${userId.read() ?? ''} ${address.read() ?? ''}`;

  // ---- what was signed and isn't answered
  const boxOf = (owner: string): string => `loan-open:${owner}`;
  function kept(owner: string | null): Open | null {
    if (owner === null) return null;
    try {
      const raw = box.getItem(boxOf(owner));
      return raw === null ? null : (keptSchema.safeParse(JSON.parse(raw)).data ?? null);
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
        return why ?? no('next.loan_not_done', `That didn’t happen. ${NOTHING}`);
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
    if (result.kind === 'rejected') return settle(owner, open, no('next.wallet_rejected', `You turned it down in your wallet. ${NOTHING}`));
    if (result.kind === 'waiting') return no('next.wallet_waiting', `Another request is still open in your wallet. ${NOTHING}`);
    // Only the book of our service proves that something signed never went out. Asking also takes it back for good.
    return settle(owner, open, no(('code' in result && result.code) || 'next.refused', said(result.message, NOTHING)));
  }

  async function does(make: (key: string, loan: Loan['value']) => Asked | Refused): Promise<Refused | null> {
    const [user, owner, who] = [userId.read(), address.read(), whose()];
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (owner === null) return no('next.no_wallet', 'Open your wallet first: it signs.');
    const done = await alone(owner, async (): Promise<Refused | null> => {
      const before = kept(owner);
      if (before) {
        const why = await settle(owner, before);
        if (why === null)
          return no('next.loan_done_before', 'What you asked for before is done. Look at it, then press again if you want more.');
        if (kept(owner)) return why;
      }
      // Asked anew right before it is signed, so that it is about what is there now.
      const loan = await ask(owner);
      if (!loan.ok) return no('next.loan_unread', AWAY);
      const intent = make(`loan:${crypto.randomUUID()}`, loan.data.value);
      if ('refused' in intent) return intent;
      const open: Open = { does: intent.kind, amount: intent.amount, key: intent.moveKey };
      const actions = createVenueActions(() => {
        const me: Acting = deps.acting();
        return {
          ...me,
          owner: whose() === who && me.owner?.toLowerCase() === owner ? me.owner : null,
          sign: async (request) => {
            if (whose() !== who || request.kind !== 'typedData' || !isAsked(request.typedData, intent, owner))
              return { status: 'failed', reason: 'invalid_request', message: DIFFERS.words };
            // Written down before anybody signs. A browser that can't keep it could do it twice.
            if (!note(owner, open))
              return { status: 'failed', reason: 'invalid_request', message: `This browser can’t keep what it sends. ${NOTHING}` };
            return me.sign(request);
          },
        };
      }, noOrders('Only a loan leaves from here.'));
      return after(owner, open, await actions.run(intent));
    });
    again(keyOf(owner));
    moved();
    return done ? done.done : no('next.elsewhere', 'Your wallet is busy with something in another tab. Finish that first.');
  }

  return {
    owner: userId,
    now: live(
      (get) => `${get(userId) ?? ''} ${get(address) ?? ''}`,
      (get): Answer<BorrowNow> => {
        if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see it.', over: true };
        const owner = get(address);
        if (owner === null) return { missing: 'unread', why: 'Open your wallet to see it.' };
        const [one, ready] = [get(loanOf(owner)), get(deps.ready)];
        if (!one.data) return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
        const { asset, owed, charged, yearly, most, least, coins, sells } = one.data.value;
        return {
          value: {
            asset,
            owed,
            cost: charged,
            yearly,
            most,
            least,
            coins: coins.map((c) => ({ coin: c.asset, free: c.free, behind: c.pledged, price: c.price, room: c.room })),
            sells,
            ready,
          },
          at: one.at,
          ...(one.failure ? { late: true } : {}),
        };
      },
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
    borrow: ({ amount, coin, most }) =>
      does((moveKey, loan) => ({ kind: 'borrow', asset: loan.asset, amount, behind: { asset: coin, most }, moveKey })),
    repay: (what) =>
      does((moveKey, loan) => {
        const owed = dec(loan.owed) ?? ZERO;
        if (owed === ZERO) return no('next.loan_none', 'You owe nothing here any more.');
        // An hour may be over until it is signed. The exchange never takes more than is owed.
        const amount = what === 'all' ? str(toMicro(add(owed, add(times(owed, dec('0.001')!), dec('0.01')!)))) : what.amount;
        return { kind: 'repay', asset: loan.asset, amount, moveKey };
      }),
  };
}
let seenOpen: { readonly key: string; readonly is: Pick<Open, 'does' | 'amount'> } | null = null;
const toMicro = (value: NonNullable<ReturnType<typeof dec>>): NonNullable<ReturnType<typeof dec>> => {
  const [whole = '0', parts = ''] = str(value).split('.');
  return dec(`${whole}.${parts.slice(0, 6) || '0'}`)!;
};
