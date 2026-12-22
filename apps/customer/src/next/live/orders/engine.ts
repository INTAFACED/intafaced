import {
  canonical,
  chooseSigner,
  createVenueActions,
  draftId,
  entryAnswer,
  keys,
  protectionClientId,
  readExitsNow,
  runExitMove,
  SESSION_NEEDED,
  whenConnected,
  type Acting,
  type ActionResult,
  type ExitLeg,
  type VenueApi,
  type VenueOrder,
  type VenueUp,
} from '../../../features/trade/plain';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import type { ApiClient } from '../../../shared/api';
import type { Draft, Guard, Hold, Known, Live, Outcome, Preview, Refused, Reviewed } from '../../plug';
import { cell } from '../cell';
import { dec, ZERO } from './amounts';
import { positionIn, readFacts, type Facts } from './facts';
import { guardsOf } from './guards';
import { asHold, findOut, holdBook, type Asked, type Found, type Held, type HoldBook, type Proof, type Told } from './holds';
import { leftovers, plan, stillOpen, type Plan, type Step } from './plan';
import { blank, covered, judgeClose, judgeOpen, judgeProtect } from './rules';
import { clock, coinOf, notSent, shown, type Refusal } from './words';

/** A review speaks for half a minute, like the desk's own. */
const REVIEW_MS = 30_000;
const LOOK_MS = 4_000;
const LOOKED_AT_MS = 12_000;
const ASK_AGAIN_MS = 3_000;

export interface OrdersDeps {
  /** Asked for each time: a renewed sign-in has a client of its own. */
  readonly api: () => ApiClient;
  readonly venue: () => VenueApi;
  readonly status: () => VenueUp | null;
  readonly acting: () => Acting;
  readonly box?: Pick<Storage, 'getItem' | 'setItem'>;
  readonly locks?: Pick<LockManager, 'request'>;
  /** Called when something of ours may have changed the account, so that what is on the screen is read again. */
  readonly moved?: () => void;
}

interface Made {
  readonly plan: Plan;
  readonly turn: number;
  readonly owner: string;
  sending?: Promise<Outcome>;
}

type Part = NonNullable<Extract<Outcome, { result: 'accepted' }>['parts']>[number];
type Sent =
  | {
      readonly is: 'taken';
      readonly filled: string;
      readonly price: string | null;
      readonly ids: readonly string[];
      readonly protected?: boolean;
      /** When one signed action was several orders, what became of each. */
      readonly parts?: readonly Part[];
    }
  | { readonly is: 'refused'; readonly refusal: Refusal }
  | { readonly is: 'unanswered' };

const refused = ({ refused: code, words }: Refusal): Outcome => ({ result: 'refused', code, words });

/** Notes what is about to leave the browser. It throws when that can't be kept, and then nothing leaves. */
type Note = (proof: Proof, asked?: Asked) => void;

const frozen = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};

const UNREADABLE: Refusal = {
  refused: 'next.no_memory',
  words: "This browser can't show what it sent before, so an order could go out twice. Nothing was sent.",
};

/** What moved between two reviews of the same draft, in words. */
function movedSince(before: Preview, now: Preview): string[] {
  const names = [
    ['price', 'The price'],
    ['worst', 'The worst price'],
    ['size', 'The size'],
    ['margin', 'The margin'],
    ['ifStop', 'What the stop would cost'],
  ] as const;
  const lines = names.flatMap(([key, name]) => {
    const [was, is] = [before[key], now[key]];
    return was !== null && is !== null && was !== is ? [`${name} went from ${shown(was)} to ${shown(is)}.`] : [];
  });
  const [was, is] = [before.liquidation.after, now.liquidation.after];
  if (was !== null && is !== null && was !== is) lines.push(`The liquidation price went from ${shown(was)} to ${shown(is)}.`);
  return lines;
}

const HELD = (held: Held) => ({
  refused: 'next.held',
  words: `Something sent in ${coinOf(held.market)} at ${clock(held.since)} has no answer yet. We are asking the exchange. Until it answers, nothing else goes out in ${coinOf(held.market)}.`,
});

export function createOrders({ api, venue, status, acting, box = localStorage, locks = navigator.locks, moved }: OrdersDeps) {
  const actions = createVenueActions(acting);
  /** Only what `review` puts here can be sent. A copy, an edited one or one made by hand is not in it. */
  const made = new WeakMap<Reviewed, Made>();
  const holds = cell<readonly Hold[]>({ is: 'known', value: [], at: Date.now() });
  const told = cell<readonly Told[]>({ is: 'known', value: [], at: Date.now() });
  const lastReview = new Map<string, Preview>();
  const known = new Map<string, Facts>();
  const looked = new Map<string, number>();
  const looks = cell<number>({ is: 'known', value: 0, at: Date.now() });
  let reviews = 0;

  const book = (): HoldBook | null => {
    const { owner } = acting();
    return owner ? holdBook(owner, box) : null;
  };
  const tellHolds = () => {
    const mine = book();
    const at = Date.now();
    try {
      holds.set({ is: 'known', value: (mine?.list() ?? []).map(asHold), at });
      told.set({ is: 'known', value: mine?.told() ?? [], at });
    } catch {
      holds.set({ is: 'unknown', why: UNREADABLE.words });
    }
  };

  const read = async (market: string) => {
    const up = status();
    const { owner } = acting();
    if (!owner) return { ok: false as const, refusal: { refused: 'next.no_wallet', words: 'Connect the wallet you trade with first.' } };
    if (!up) return { ok: false as const, refusal: { refused: 'next.exchange_away', words: "The exchange can't be reached right now." } };
    const answer = await readFacts({ venue: venue(), api: api(), status: up, owner }, market);
    if (answer.ok) {
      known.set(market, answer.facts);
      const n = looks.read();
      looks.set({ is: 'known', value: n.is === 'known' ? n.value + 1 : 1, at: Date.now() });
    }
    return answer;
  };

  const marketOf = (draft: Draft): string | null => {
    if ('market' in draft && draft.market) return draft.market;
    if (draft.do === 'cancel' && draft.orders !== 'all') {
      for (const facts of known.values())
        for (const o of facts.orders) if (draft.orders.some((id) => id === o.venueClientOrderId || id === o.venueOrderId)) return o.symbol;
    }
    return null;
  };

  function preview(draft: Draft): Preview {
    const market = marketOf(draft);
    const facts = market ? known.get(market) : undefined;
    if (market) {
      const last = looked.get(market);
      looked.set(market, Date.now());
      if (last === undefined) void read(market);
    }
    if (!facts || !market) return EMPTY;
    if (draft.do === 'open') return judgeOpen(draft, facts).preview;
    if (draft.do === 'close') return judgeClose(draft, facts).preview;
    if (draft.do === 'protect') return judgeProtect(draft, facts).preview;
    const planned = plan(draft, facts);
    if (planned.ok) return planned.plan.preview;
    return { ...blank(facts), problems: [{ field: 'market', words: planned.refusal.words, weight: 'stops' }] };
  }

  async function review(asked: Draft): Promise<Reviewed | Refused> {
    // Fixed here: what a screen does to its own draft afterwards changes nothing that was reviewed.
    const draft = frozen(structuredClone(asked));
    const market = marketOf(draft);
    if (!market) return { refused: 'next.no_market', words: 'Pick a market first.' };
    const { owner } = acting();
    let turn = 0;
    try {
      const mine = book();
      const held = mine?.of(market);
      if (held) return HELD(held);
      turn = mine?.turn(market) ?? 0;
    } catch {
      return UNREADABLE;
    }
    const read = await readFor(draft.do === 'close', market);
    if (!read.ok) return read.refusal;
    const { facts, from } = read;
    const planned = plan(draft, facts);
    if (!planned.ok) return planned.refusal;
    if (!planned.plan.closes)
      // Our service and the exchange judge a new order too: limits, freezes and what the exchange itself refuses.
      for (const step of planned.plan.steps) {
        if (step.do !== 'order') continue;
        const judged = await venue().preview(facts.owner, step.intent);
        if (!judged.ok) return notSent({ kind: 'refused', code: judged.code, message: judged.message, beforeWallet: true })!;
      }
    reviews += 1;
    const { preview, words } = planned.plan;
    const name = JSON.stringify(draft);
    const before = lastReview.get(name);
    const changed = before ? movedSince(before, preview) : [];
    lastReview.set(name, preview);
    const reviewed = frozen({
      id: `${Date.now().toString(36)}-${reviews}`,
      draft,
      preview: structuredClone(preview),
      words: from === null ? words : `${words} Your account can't be read right now: this is how it was at ${clock(from)}.`,
      until: (from === null ? facts.at : Date.now()) + REVIEW_MS,
      ...(changed.length > 0 ? { changed } : {}),
    }) as Reviewed;
    made.set(reviewed, { plan: planned.plan, turn, owner: owner! });
    return reviewed;
  }

  /** A close may rest on what was read last: it can only make a position smaller, so a failed read never stops it. */
  async function readFor(closes: boolean, market: string) {
    const answer = await read(market);
    if (answer.ok) return { ok: true as const, facts: answer.facts, from: null };
    const last = known.get(market);
    if (closes && last && last.owner === acting().owner) return { ok: true as const, facts: last, from: last.at };
    return answer;
  }

  function send(reviewed: Reviewed): Promise<Outcome> {
    const mine = made.get(reviewed);
    if (!mine) return Promise.resolve(refused({ refused: 'next.not_reviewed', words: 'Review this first. Nothing was sent.' }));
    mine.sending ??= sendOnce(reviewed, mine);
    return mine.sending;
  }

  const old = (reviewed: Reviewed) =>
    Date.now() >= reviewed.until
      ? { refused: 'next.review_old', words: 'This review is too old. Nothing was sent. Review it again.' }
      : null;

  const accountTurn = <T>(mine: Made, run: () => Promise<T>): Promise<T> =>
    mine.plan.spends ? locks.request(`if.next.account.${mine.owner}`, run) : run();

  async function sendOnce(reviewed: Reviewed, mine: Made): Promise<Outcome> {
    const { market } = mine.plan;
    const coin = coinOf(market);
    const outdated = old(reviewed);
    if (outdated) return refused(outdated);
    // One market, one sender: across every tab of this browser, from the last check until the answer. Orders that use the
    // same free money wait for each other, so that the second is judged on what the first left.
    return locks.request(`if.next.market.${mine.owner}.${market}`, { ifAvailable: true }, async (lock): Promise<Outcome> => {
      if (!lock)
        return refused({ refused: 'next.busy', words: `Something else is being sent in ${coin} right now. Nothing was sent from here.` });
      return accountTurn(mine, () => sendInTurn(reviewed, mine));
    });
  }

  async function sendInTurn(reviewed: Reviewed, mine: Made): Promise<Outcome> {
    const { market } = mine.plan;
    const coin = coinOf(market);
    const holdsHere = holdBook(mine.owner, box);
    if (acting().owner !== mine.owner)
      return refused({ refused: 'next.other_wallet', words: 'Another wallet is connected now. Nothing was sent. Review it again.' });
    try {
      const held = holdsHere.of(market);
      if (held) return refused(HELD(held));
    } catch {
      return refused(UNREADABLE);
    }
    if (holdsHere.turn(market) !== mine.turn)
      return refused({
        refused: 'next.turn_passed',
        words: `Something else was sent in ${coin} after this review. Nothing was sent now. Review it again.`,
      });
    const now = await readFor(mine.plan.closes, market);
    if (!now.ok) return refused(now.refusal);
    const why = (now.from === null ? mine.plan.again(now.facts) : null) ?? old(reviewed);
    if (why) return refused(why);
    try {
      holdsHere.next(market);
    } catch {
      return refused(UNREADABLE);
    }
    let hold: Held = { review: reviewed.id, market, since: Date.now(), words: '', sent: [], asked: [] };
    const note: Note = (proof, asked) => {
      const since = Date.now();
      const words = `${reviewed.words} Sent at ${clock(since)}, no answer yet. Don't send it again: we are asking the exchange.`;
      const next = { ...hold, since, words, sent: [...hold.sent, proof], asked: asked ? [...hold.asked, asked] : hold.asked };
      // Written down first. If that fails it throws, and the signature never leaves this browser.
      holdsHere.put(next);
      hold = next;
      tellHolds();
    };
    const parts: Part[] = [];
    let main: Extract<Sent, { is: 'taken' }> | null = null;
    let stopped: Refusal | null = null;
    for (const step of mine.plan.steps) {
      const before = hold.sent.length;
      // It threw before anything was noted as sent: nothing went out. After that, nobody knows.
      const sent = await sendStep(step, now.facts, note).catch((): Sent =>
        hold.sent.length > before
          ? { is: 'unanswered' }
          : { is: 'refused', refusal: { refused: 'next.failed', words: 'That went wrong before anything was sent.' } },
      );
      if (sent.is === 'unanswered') {
        moved?.();
        return { result: 'unanswered', words: hold.words };
      }
      if (sent.is === 'refused') {
        stopped = sent.refusal;
        parts.push({ market, words: sent.refusal.words, state: 'refused' });
        break;
      }
      // Answered: only what follows can still be open. An earlier step that is asked about again would only confirm itself.
      hold = { ...hold, sent: [], asked: [] };
      parts.push(...(sent.parts ?? [{ market, words: step.words, state: 'done' as const }]));
      if (main === null || step.do === 'order') main = sent;
    }
    holdsHere.drop(reviewed.id);
    tellHolds();
    moved?.();
    if (main === null) return refused(stopped ?? { refused: 'next.failed', words: 'Nothing was sent.' });
    const after = await read(market);
    const position = after.ok ? positionIn(after.facts) : null;
    const isProtected = after.ok ? position !== null && covered(position, after.facts.orders) : (main.protected ?? false);
    return {
      result: 'accepted',
      filled: main.filled,
      price: main.price,
      orders: main.ids,
      protected: isProtected || (position === null && main.protected === true),
      ...(parts.length > 1 ? { parts } : {}),
    };
  }

  async function sendStep(step: Step, facts: Facts, note: Note): Promise<Sent> {
    switch (step.do) {
      case 'order':
        return sendOrder(step, facts, note);
      case 'act': {
        const { key } = step;
        const onSigned = () => note(step.gone.length > 0 ? { by: 'gone', ids: [...step.gone], key } : { by: 'answer', key });
        return taken(await actions.run(step.intent, { actionKey: key, ...(step.removesStop ? { removesStop: true } : {}), onSigned }));
      }
      case 'exit':
        return placeExit({ ...step, symbol: facts.market.symbol }, note);
      case 'move':
        return moveExit(step, note);
      case 'sweep':
        return sweep(step, facts, note);
    }
  }

  /** Cancels what a close leaves behind. A stop goes only when the exchange shows that nothing is open any more. */
  async function sweep({ orders }: Extract<Step, { do: 'sweep' }>, { market: { symbol }, owner }: Facts, note: Note): Promise<Sent> {
    const nothing: Sent = { is: 'taken', filled: '0', price: null, ids: [], parts: [] };
    for (let look = 0; look < 4; look += 1) {
      if (look > 0) await new Promise((resolve) => setTimeout(resolve, 700));
      const now = await read(symbol);
      if (!now.ok) continue;
      const open = positionIn(now.facts) !== null;
      if (open && orders === 'keep' && look < 3) continue;
      const entries = orders === 'cancel' ? now.facts.orders.filter((o) => o.symbol === symbol && !o.reduceOnly) : [];
      const gone = [...entries, ...(open ? [] : leftovers(now.facts))].map((o) => o.venueClientOrderId).filter((id) => id !== null);
      if (gone.length === 0) return nothing;
      const step: Extract<Step, { do: 'act' }> = {
        do: 'act',
        words: '',
        intent: { kind: 'cancel_orders', orders: gone.map((id) => ({ symbol, venueClientOrderId: id })) },
        key: keys.cancelBatch(owner, draftId(Date.now(), exitsMade++)),
        gone,
        removesStop: !open,
      };
      const sent = await sendStep(step, now.facts, note);
      const words = `${gone.length} ${gone.length === 1 ? 'order' : 'orders'} that still rested ${gone.length === 1 ? 'is' : 'are'} cancelled.`;
      return sent.is === 'taken' ? { ...sent, parts: [{ market: symbol, words, state: 'done' }] } : sent;
    }
    return {
      is: 'refused',
      refusal: { refused: 'next.not_swept', words: "The account can't be read right now, so what still rests there wasn't cancelled." },
    };
  }

  function taken(result: ActionResult): Sent {
    const refusal = notSent(result);
    if (refusal) return { is: 'refused', refusal };
    if (result.kind !== 'outcome' || !result.outcome.accepted) return { is: 'unanswered' };
    const order = result.outcome.order;
    return {
      is: 'taken',
      filled: order?.filled ?? '0',
      price: order?.averagePrice ?? null,
      ids: result.clientOrderId ? [result.clientOrderId] : [],
    };
  }

  async function sendOrder({ intent, together, words }: Extract<Step, { do: 'order' }>, facts: Facts, note: Note): Promise<Sent> {
    const { owner } = facts;
    const sentAt = Date.now();
    const result = await actions.run(together?.intent ?? intent, {
      onSigned: () => {
        const key = together?.intent.actionKey ?? intent.clientOrderKey;
        note({ by: 'order', id: together?.entryId ?? venueClientOrderId(facts.status.venue.id, intent.clientOrderKey), key });
      },
    });
    const answer = together ? entryAnswer(result) : result;
    const entry = taken(answer);
    if (entry.is !== 'taken' || !together) return entry;
    const market = facts.market.symbol;
    const part = (text: string, state: Part['state']): Part => ({ market, words: text, state });
    const named = (kind: ExitLeg[0]) => (kind === 'stop_loss' ? 'stop' : 'target');
    const exits = await readExitsNow({ sent: together, answer: result, sentAt }, (id) => venue().orderByClientId(owner, id));
    if (exits.is === 'nothing')
      return {
        is: 'refused',
        refusal: { refused: 'next.not_filled', words: 'The price moved before the exchange could fill it. Nothing was bought or sold.' },
      };
    if (exits.is === 'unread') return { is: 'unanswered' };
    const waits = exits.is === 'waiting';
    const stands = (kind: ExitLeg[0]) => (exits.is === 'missing' ? !exits.missing.includes(kind) : exits.set.includes(kind));
    const lines = together.exits.map((one) => {
      const name = `${named(one.kind)} at ${shown(one.trigger)}`;
      if (!stands(one.kind)) return part(`The exchange turned down the ${name}.`, 'refused');
      return part(waits ? `The ${name} starts with the first part that fills.` : `The ${name} stands.`, 'done');
    });
    const ids = [together.entryId, ...together.exits.filter((one) => stands(one.kind)).map((one) => one.id)];
    const answered = { ...entry, filled: exits.filled, ids };
    const stop = together.exits.find((one) => one.kind === 'stop_loss');
    if (!stop || stands('stop_loss'))
      return { ...answered, protected: stop !== undefined && !waits, parts: [part(words, 'done'), ...lines] };
    if (waits) {
      // It rests without the stop that was asked for, and could fill at any moment: it is taken back.
      const key = keys.cancelBatch(owner, draftId(Date.now(), exitsMade++));
      const orders = [{ symbol: market, venueClientOrderId: together.entryId }];
      const back = {
        do: 'act',
        words: '',
        intent: { kind: 'cancel_orders', orders },
        key,
        gone: [together.entryId],
        removesStop: false,
      } as const;
      const gone = await sendStep(back, facts, note);
      if (gone.is === 'unanswered') return gone;
      if (gone.is === 'taken' && (dec(exits.filled) ?? ZERO) === ZERO)
        return {
          is: 'refused',
          refusal: {
            refused: 'next.stop_turned_down',
            words: 'The exchange turned down the stop, so the order was taken back. Nothing was bought or sold.',
          },
        };
      lines.push(gone.is === 'taken' ? part('The rest of the order was taken back.', 'done') : part(gone.refusal.words, 'refused'));
    }
    // The exchange took the order and turned its stop down. The person asked for that stop, so it is set at once on its own.
    const again = await positionNow(market);
    const size = again ? stillOpen(again.position, again.orders) : null;
    if (size === null) return { ...answered, protected: again !== null, parts: [part(words, 'done'), ...lines] };
    const side = intent.side === 'buy' ? 'sell' : 'buy';
    const set = await placeExit({ do: 'exit', words: '', role: 'stop_loss', side, size, at: stop.trigger, symbol: market }, note);
    if (set.is === 'unanswered') return set;
    const second =
      set.is === 'taken'
        ? part(`The stop at ${shown(stop.trigger)} was set on its own.`, 'done')
        : part(`Your position has no stop: ${set.refusal.words}`, 'refused');
    return { ...answered, protected: set.is === 'taken', parts: [part(words, 'done'), ...lines, second] };
  }

  const positionNow = async (market: string) => {
    const now = await read(market);
    const position = now.ok ? positionIn(now.facts) : null;
    return now.ok && position ? { position, orders: now.facts.orders } : null;
  };

  let exitsMade = 0;
  async function placeExit(step: Extract<Step, { do: 'exit' }> & { symbol: string }, note: Note): Promise<Sent> {
    const { owner, connect, session } = acting();
    if (!owner) return { is: 'refused', refusal: { refused: 'next.no_wallet', words: 'Connect the wallet you trade with first.' } };
    const choice = chooseSigner('place_order', owner, session());
    if ('needs' in choice)
      return { is: 'refused', refusal: notSent({ kind: 'refused', code: SESSION_NEEDED, message: '', beforeWallet: true })! };
    const created = await whenConnected({ connect, owner }, () =>
      venue().createProtection({
        owner,
        symbol: step.symbol,
        kind: step.role,
        side: step.side,
        quantity: canonical(step.size),
        triggerSource: 'mark',
        triggerPrice: step.at,
        clientOrderId: protectionClientId(Date.now(), exitsMade++),
        signer: choice.signer,
      }),
    );
    if ('kind' in created)
      return { is: 'refused', refusal: { refused: 'next.wallet_failed', words: created.detail ?? 'The wallet was not connected.' } };
    if (!created.ok) {
      const refusal = notSent({ kind: 'refused', code: created.code, message: created.message, beforeWallet: true })!;
      return { is: 'refused', refusal };
    }
    if (created.data.restsOn !== 'venue') return { is: 'taken', filled: '0', price: null, ids: [] };
    const { actionKey, prepared } = created.data;
    const id = prepared.venueClientOrderId;
    const asked: Asked = { kind: step.role === 'stop_loss' ? 'stop' : 'target', trigger: step.at, covers: step.size, id: id ?? actionKey };
    const onSigned = () => note(id ? { by: 'order', id, key: actionKey } : { by: 'answer', key: actionKey }, asked);
    return taken(await actions.sendPrepared(created.data, { onSigned }));
  }

  async function moveExit({ order, at }: Extract<Step, { do: 'move' }>, note: Note): Promise<Sent> {
    const { owner, connect, session } = acting();
    const id = order.venueClientOrderId;
    if (!owner || !id) return { is: 'refused', refusal: { refused: 'next.no_wallet', words: 'Connect the wallet you trade with first.' } };
    const choice = chooseSigner('place_order', owner, session());
    if ('needs' in choice)
      return { is: 'refused', refusal: notSent({ kind: 'refused', code: SESSION_NEEDED, message: '', beforeWallet: true })! };
    let last: Sent = { is: 'taken', filled: '0', price: null, ids: [id] };
    const end = await runExitMove<Sent>(3, async (placed) => {
      const asked = await whenConnected({ connect, owner }, () =>
        venue().moveTrigger({ owner, symbol: order.symbol, venueClientOrderId: id, triggerPrice: at, signer: choice.signer }),
      );
      if ('kind' in asked)
        return {
          kind: 'refused',
          again: false,
          refusal: { is: 'refused', refusal: { refused: 'next.wallet_failed', words: asked.detail ?? 'The wallet was not connected.' } },
        };
      if (!asked.ok) {
        if (placed && asked.code === 'trade.trigger_not_resting') return { kind: 'done' };
        const refusal = notSent({ kind: 'refused', code: asked.code, message: asked.message, beforeWallet: true })!;
        return { kind: 'refused', again: true, refusal: { is: 'refused', refusal } };
      }
      const { does, prepared, actionKey, next } = asked.data;
      const proof = (): Proof =>
        does === 'cancel'
          ? { by: 'gone', ids: [id], key: actionKey }
          : does === 'place' && prepared.venueClientOrderId
            ? { by: 'order', id: prepared.venueClientOrderId, key: actionKey }
            : { by: 'trigger', id, price: at, key: actionKey };
      const kind = /stop/.test(order.trigger?.role ?? '') ? 'stop' : 'target';
      const guard: Asked | undefined = does === 'cancel' ? undefined : { kind, trigger: at, covers: order.remaining, id };
      const sent = taken(await actions.sendPrepared(asked.data, { onSigned: () => note(proof(), guard) }));
      if (sent.is !== 'taken') return { kind: 'refused', again: sent.is === 'refused', refusal: sent };
      last = sent;
      return next === 'done' ? { kind: 'done' } : { kind: 'more', placed: does === 'place' };
    });
    if (end.kind === 'refused') return end.refusal;
    if (end.kind === 'unfinished')
      return {
        is: 'refused',
        refusal: { refused: 'next.move_unfinished', words: 'The new one stands, and the old one is still there too.' },
      };
    return last;
  }

  /** Asks about one hold. It ends when every thing that may have gone out is answered for, never because time passed. */
  async function ask(held: Held): Promise<void> {
    const { owner } = acting();
    if (!owner) return;
    const finds: Found[] = [];
    for (const proof of held.sent) finds.push(await findOut({ venue: venue(), api: api(), owner }, proof));
    if (finds.some((one) => one.is === 'waiting')) return;
    const mine = holdBook(owner, box);
    if (mine.of(held.market)?.review !== held.review) return;
    const last = finds.at(-1);
    const coin = coinOf(held.market);
    const words =
      last?.is === 'reached'
        ? await became(held, coin)
        : last?.is === 'refused'
          ? `The exchange turned down what was sent in ${coin}${last.why ? `: ${last.why}` : ''}. Nothing was bought or sold.`
          : `What was sent in ${coin} never reached the exchange, and it can't any more. You can send it again.`;
    mine.tell({ market: held.market, at: Date.now(), words, reached: last?.is === 'reached' });
    mine.drop(held.review);
    tellHolds();
    moved?.();
    void read(held.market);
  }

  async function became(held: Held, coin: string): Promise<string> {
    const proof = held.sent.at(-1);
    if (proof?.by !== 'order') return `What was sent in ${coin} did reach the exchange.`;
    const back = await venue().orderByClientId(acting().owner ?? '', proof.id);
    const order: VenueOrder | null = back.ok ? back.data.value : null;
    if (!order) return `What was sent in ${coin} did reach the exchange.`;
    const did = order.side === 'buy' ? 'bought' : 'sold';
    if (!order.trigger && order.status !== 'open' && (dec(order.filled) ?? ZERO) === ZERO)
      return `Your order did reach the exchange in ${coin}, and the price had moved: nothing was bought or sold.`;
    if (order.trigger)
      return `The ${/stop/.test(order.trigger.role) ? 'stop' : 'target'} in ${coin} at ${shown(order.trigger.price)} did reach the exchange.`;
    return `Your order did reach the exchange: ${did} ${shown(order.filled)} of ${shown(order.amount)} ${coin}${order.averagePrice ? ` at ${shown(order.averagePrice)}` : ''}.`;
  }

  function guards(market: string): Known<readonly Guard[]> {
    const facts = known.get(market);
    if (!facts) return { is: 'loading' };
    const position = positionIn(facts);
    let asked: readonly Asked[];
    try {
      asked = book()?.of(market)?.asked ?? [];
    } catch {
      return { is: 'unknown', why: UNREADABLE.words };
    }
    if (facts.owed === null) return { is: 'unknown', why: "The stops our engine still sets can't be read right now." };
    const value = position ? guardsOf(position, facts.orders, facts.owed, asked) : [];
    return { is: Date.now() - facts.at < REVIEW_MS ? 'known' : 'old', value, at: facts.at };
  }

  /** Keeps asking about whatever has no answer, and keeps the figures of the markets somebody is looking at fresh. */
  function start(): () => void {
    tellHolds();
    let asking = false;
    const askAll = setInterval(() => {
      if (asking) return;
      let list: readonly Held[] = [];
      try {
        list = book()?.list() ?? [];
      } catch {
        return tellHolds();
      }
      if (list.length === 0) return;
      asking = true;
      void Promise.all(
        list.map((held) =>
          locks.request(`if.next.market.${acting().owner}.${held.market}`, { ifAvailable: true }, async (lock) =>
            lock ? ask(held) : undefined,
          ),
        ),
      ).finally(() => (asking = false));
    }, ASK_AGAIN_MS);
    const look = setInterval(() => {
      for (const [market, at] of looked) if (Date.now() - at < LOOKED_AT_MS) void read(market);
    }, LOOK_MS);
    const other = (event: StorageEvent) => (event.key === null || book()?.keys.includes(event.key) ? tellHolds() : undefined);
    window.addEventListener('storage', other);
    return () => {
      clearInterval(askAll);
      clearInterval(look);
      window.removeEventListener('storage', other);
    };
  }

  return {
    /** What was last read about a market, for a page that has no reads of its own. */
    seen: (market: string): Facts | null => known.get(market) ?? null,
    preview,
    review,
    send,
    holds: holds as Live<readonly Hold[]>,
    told: told as Live<readonly Told[]>,
    looks: looks as Live<number>,
    /** Every stop and target on one market's position, with what it is worth now. Unknown is never "no stop". */
    guards,
    start,
  };
}
export type Orders = ReturnType<typeof createOrders>;

const NOTHING = { equity: '0', free: '0', marginUsed: '0' };
const EMPTY: Preview = {
  problems: [{ field: 'market', words: 'Reading the market.', weight: 'stops' }],
  size: null,
  value: null,
  margin: null,
  price: null,
  slippage: null,
  worst: null,
  fee: null,
  liquidation: { before: null, after: null },
  ifStop: null,
  ifTarget: null,
  before: NOTHING,
  after: NOTHING,
};
