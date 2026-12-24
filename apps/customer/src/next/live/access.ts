import {
  answerSessionKeyAsks,
  bindLiveKey,
  connectWallet,
  createTradingSessionApi,
  createVenueWalletApi,
  heldKey,
  joinLiveSession,
  keyFor,
  type HeldKey,
  type SessionView,
} from '../../features/protocol/plain';
import { compare, dec, ZERO } from '../../data/decimal';
import {
  createVenueActions,
  draftId,
  keys,
  noOrders,
  startSession,
  venueApi,
  type Acting,
  type SessionSigning,
  type VenueUp,
} from '../../features/trade/plain';
import type { Refused } from '../plug';
import { notSent, refusedAs } from './orders/words';
import { cell } from './cell';
import type { ApiClient } from '../../shared/api';
import type { SignRequest, SignResult } from '../../features/protocol/plain';

export interface Person {
  userId(): string | null;
  api(): ApiClient;
  watch(onChange: () => void): () => void;
}
export interface Wallet {
  address(): string | null;
  sign(request: SignRequest, chainId: number): Promise<SignResult>;
  watch(onChange: () => void): () => void;
}

/** What a person still has to allow before an order can go out, each asked for once. */
export type Allow = 'trading' | 'fee' | 'stops';
export interface Access {
  readonly wallet: string | null;
  readonly missing: readonly { readonly what: Allow; readonly words: string }[];
  /** Something about this wallet was never answered yet, so nobody can say that it may trade. */
  readonly unsure: boolean;
}

export const ALLOW: Readonly<Record<Allow, string>> = {
  trading: 'Allow this tab to trade for you. Your wallet signs once; it can trade, and never withdraw.',
  fee: 'Agree to the INTAFACED fee. Your wallet signs once.',
  stops:
    'Allow INTAFACED to run your stops: on each part of an order that fills in parts, and on coins you own. Your wallet signs once; it can trade, and never withdraw.',
};
const SAY: Readonly<Record<Parameters<Acting['say']>[0], string>> = {
  'Connect declined': 'The wallet was not connected. Nothing was sent.',
  'Signer not on venue network': 'Connect the wallet you trade with first. Nothing was sent.',
  'Session needed': 'Allow trading in this tab first. Nothing was sent.',
  'Session key gone': 'Trading is no longer allowed in this tab. Allow it again. Nothing was sent.',
  'Approve our fee': 'Agree to the INTAFACED fee',
  'Prepare unread': 'Our own service gave no answer that could be read, so this press sent nothing. Try again in a moment.',
};
const LOOK_MS = 4_000;
const ALLOWED_MS = 60_000;
const ALL = ['trading', 'fee', 'stops'] as const;

export function createAccess(person: Person, wallet: Wallet) {
  const now = cell<Access>();
  const up = cell<VenueUp>();
  let held: HeldKey | null = null;
  let current: SessionView | null = null;
  let running: Promise<void> | null = null;

  const status = (): VenueUp | null => {
    const known = up.read();
    return known.is === 'known' || known.is === 'old' ? known.value : null;
  };
  const owner = () => (person.userId() ? wallet.address() : null);
  const chain = () => status()?.chainId ?? 0;
  const byKey = () => status()?.tradesSignedBy === 'session_key';
  const session = (): SessionSigning => ({
    tradesSignedBy: status()?.tradesSignedBy ?? 'owner_wallet',
    live: byKey() && keyFor(current, held) === 'use' ? held : null,
  });
  const connect: Acting['connect'] = async (address) => {
    const answer = await connectWallet(createVenueWalletApi(person.api()), address, (request) => wallet.sign(request, chain()));
    if (answer.status === 'connected') return { ok: true };
    if (answer.status === 'refused') return { ok: false, detail: refusedAs(answer.failure).words };
    return { ok: false, detail: answer.status === 'failed' ? answer.message : null };
  };
  const acting = (): Acting => ({
    owner: owner(),
    venue: venueApi(person.api()),
    sign: (request) => wallet.sign(request, chain()),
    connect,
    session,
    say: (words) => SAY[words],
  });
  const actions = createVenueActions(acting, noOrders('Only the ticket sends orders. Nothing was sent.'));

  /** What this wallet has allowed, as it was answered last. Null: nobody could say yet. */
  let of: { who: string; has: Record<Allow, boolean | null>; at: Record<Allow, number> } | null = null;
  const asks: Record<Allow, number> = { trading: 0, fee: 0, stops: 0 };
  /** The last question whose answer counts: whatever was asked up to it, and answers later, is out of date. */
  const settled: Record<Allow, number> = { trading: 0, fee: 0, stops: 0 };

  /** Null when it isn't answered, or answered `late`: that takes nothing back. */
  async function allowed(what: Allow, on: VenueUp, userId: string, mine: string, late: () => boolean): Promise<boolean | null> {
    const venue = venueApi(person.api());
    if (what === 'trading') {
      if (!byKey()) return true;
      const answer = await createTradingSessionApi(person.api()).session(mine);
      if (late()) return null;
      if (!answer.ok) return current ? session().live !== null : null;
      current = answer.data.current;
      held ??= heldKey(userId);
      held = bindLiveKey(userId, current, held) ?? (await joinLiveSession(userId, current, held)) ?? held;
      return session().live !== null;
    }
    if (what === 'fee') {
      if (!on.builder) return true;
      const answer = await venue.builderFeeApproval(mine);
      return answer.ok ? compare(dec(answer.data.value) ?? ZERO, dec(on.builder.feeBps) ?? ZERO) >= 0 : null;
    }
    const answer = await venue.protectionAgent(mine);
    return answer.ok ? answer.data.approved : null;
  }
  const whose = (userId: string, mine: string) => `${userId} ${mine}`;
  /** `given`: the wallet just gave this permission, so a yes also counts over every question that is still open. */
  async function learn(what: Allow, on: VenueUp, userId: string, mine: string, given = false): Promise<boolean | null> {
    const turn = (asks[what] += 1);
    const late = () => turn <= settled[what];
    const yes = await allowed(what, on, userId, mine, late);
    if (!late() && of?.who === whose(userId, mine) && yes !== null) {
      settled[what] = given && yes ? asks[what] : turn;
      of.has[what] = yes;
      of.at[what] = Date.now();
    }
    return yes;
  }
  function tell(userId: string, mine: string) {
    if (of?.who !== whose(userId, mine)) return;
    const { has } = of;
    const missing = ALL.filter((what) => has[what] === false).map((what) => ({ what, words: ALLOW[what] }));
    now.set({ is: 'known', value: { wallet: mine, missing, unsure: ALL.some((what) => has[what] === null) }, at: Date.now() });
  }

  /** One look at a time; whoever asks meanwhile waits for that one. */
  function look(): Promise<void> {
    return (running ??= read().finally(() => (running = null)));
  }
  async function read(): Promise<void> {
    const answer = await venueApi(person.api()).status();
    if (answer.ok && answer.data.enabled && answer.data.available) up.set({ is: 'known', value: answer.data, at: Date.now() });
    else if (!answer.ok && status()) {
      // one unanswered question takes nothing back: what was allowed stays allowed until the exchange says otherwise
      const was = up.read();
      if ('value' in was) up.set({ ...was, is: 'old' });
    } else {
      const why = !answer.ok
        ? refusedAs(answer).words
        : answer.data.enabled && !answer.data.available
          ? answer.data.refusal.detail
          : 'Trading is switched off.';
      up.set({ is: 'unknown', why });
    }
    const on = status();
    const mine = owner();
    const userId = person.userId();
    if (!on) return;
    if (!mine || !userId) return now.set({ is: 'known', value: { wallet: wallet.address(), missing: [], unsure: true }, at: Date.now() });
    const who = whose(userId, mine);
    if (of?.who !== who) {
      of = { who, has: { trading: null, fee: null, stops: null }, at: { trading: 0, fee: 0, stops: 0 } };
      current = null;
      held = null;
    }
    // What the exchange keeps itself is asked again once a minute; the key of this tab every time, because it runs out.
    const { has, at } = of;
    const due = ALL.filter((what) => what === 'trading' || !has[what] || Date.now() - at[what] > ALLOWED_MS);
    await Promise.all(due.map((what) => learn(what, on, userId, mine)));
    if (owner() === mine) tell(userId, mine);
  }

  const asking = new Map<Allow, Promise<Refused | null>>();
  /** Two presses ask the wallet once: a second session would end the first. */
  function allow(what: Allow): Promise<Refused | null> {
    const now = asking.get(what) ?? ask(what).finally(() => asking.delete(what));
    asking.set(what, now);
    return now;
  }

  async function ask(what: Allow): Promise<Refused | null> {
    const mine = owner();
    const userId = person.userId();
    const on = status();
    if (!mine || !userId || !on) return { refused: 'next.no_wallet', words: 'Connect the wallet you trade with first.' };
    const venue = venueApi(person.api());
    let done = false;
    const ended = (refusal: Refused | null) => {
      done = refusal === null;
      return refusal;
    };
    try {
      if (what === 'trading') {
        const result = await startSession({
          sessions: createTradingSessionApi(person.api()),
          submit: venue.submit,
          sign: (typedData) => wallet.sign({ kind: 'typedData', typedData }, chain()),
          connect,
          userId,
          owner: mine,
          current,
          held,
          hold: (key) => void (held = key),
          forget: () => void (held = null),
        });
        if (result.kind === 'joined' || (result.kind === 'sent' && result.answer !== 'refused')) return ended(null);
        if (result.kind === 'rejected') return { refused: 'next.wallet_rejected', words: 'You turned it down in your wallet.' };
        const detail = 'message' in result ? result.message : (result.detail ?? '');
        return { refused: ('code' in result ? result.code : null) ?? 'next.not_allowed', words: detail || 'The exchange did not take it.' };
      }
      if (what === 'fee') {
        if (!on.builder) return null;
        const { address, feeBps } = on.builder;
        const key = keys.builderApproval(mine, address, feeBps, undefined, draftId());
        return ended(notSent(await actions.run({ kind: 'approve_builder_fee', builder: address, maxFeeBps: feeBps }, { actionKey: key })));
      }
      const asked = await venue.prepareProtectionAgent(mine);
      if (!asked.ok) return refusedAs(asked);
      return ended(notSent(await actions.sendPrepared(asked.data, { intent: null })));
    } finally {
      // The step is over when the screen can say so. Only what was asked for is read again, until the exchange shows it: a
      // step that looked open again too soon would ask the wallet a second time.
      for (let tries = 0; tries < 20; tries += 1) {
        if (tries > 0) await new Promise((go) => setTimeout(go, 700));
        if (!done || (await learn(what, on, userId, mine, true))) break;
      }
      tell(userId, mine);
    }
  }

  return {
    now,
    up,
    status,
    acting,
    allow,
    look,
    start(): () => void {
      const stopAnswering = answerSessionKeyAsks();
      const every = setInterval(() => void look(), LOOK_MS);
      const stops = [person.watch(() => void look()), wallet.watch(() => void look())];
      void look();
      return () => {
        clearInterval(every);
        stopAnswering();
        for (const stop of stops) stop();
      };
    },
  };
}
