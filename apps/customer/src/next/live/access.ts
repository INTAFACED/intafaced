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
  startSession,
  venueApi,
  type Acting,
  type SessionSigning,
  type VenueUp,
} from '../../features/trade/plain';
import type { Refused } from '../plug';
import { notSent, refusedAs } from './orders/words';
import type { Person } from './person';
import { cell } from './cell';
import type { Wallet } from './wallet';

/** What a person still has to allow before an order can go out, each asked for once. */
export type Allow = 'trading' | 'fee' | 'stops';
export interface Access {
  readonly wallet: string | null;
  readonly missing: readonly { readonly what: Allow; readonly words: string }[];
}

const WORDS: Readonly<Record<Allow, string>> = {
  trading: 'Allow this tab to trade for you. Your wallet signs once; it can trade, and never withdraw.',
  fee: 'Agree to the INTAFACED fee. Your wallet signs once.',
  stops:
    'Allow INTAFACED to set your stop on each part of an order that fills in parts. Your wallet signs once; it can trade, and never withdraw.',
};
const SAY: Readonly<Record<Parameters<Acting['say']>[0], string>> = {
  'Connect declined': 'The wallet was not connected. Nothing was sent.',
  'Signer not on venue network': 'Connect the wallet you trade with first. Nothing was sent.',
  'Session needed': 'Allow trading in this tab first. Nothing was sent.',
  'Session key gone': 'Trading is no longer allowed in this tab. Allow it again. Nothing was sent.',
  'Approve our fee': 'Agree to the INTAFACED fee',
};
const LOOK_MS = 4_000;

export function createAccess(person: Person, wallet: Wallet) {
  const now = cell<Access>();
  const up = cell<VenueUp>();
  let held: HeldKey | null = null;
  let current: SessionView | null = null;
  let running = false;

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
  const actions = createVenueActions(acting);

  async function look(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const venue = venueApi(person.api());
      const read = await venue.status();
      if (read.ok && read.data.enabled && read.data.available) up.set({ is: 'known', value: read.data, at: Date.now() });
      else {
        const why = !read.ok
          ? refusedAs(read).words
          : read.data.enabled && !read.data.available
            ? read.data.refusal.detail
            : 'Trading is switched off.';
        up.set({ is: 'unknown', why });
      }
      const on = status();
      const mine = owner();
      const userId = person.userId();
      if (!on || !mine || !userId) return now.set({ is: 'known', value: { wallet: wallet.address(), missing: [] }, at: Date.now() });
      if (byKey()) {
        const answer = await createTradingSessionApi(person.api()).session(mine);
        if (answer.ok) {
          current = answer.data.current;
          held ??= heldKey(userId);
          held = bindLiveKey(userId, current, held) ?? (await joinLiveSession(userId, current, held)) ?? held;
        }
      }
      const [fee, agent] = await Promise.all([on.builder ? venue.builderFeeApproval(mine) : null, venue.protectionAgent(mine)]);
      const missing: Allow[] = [];
      if (byKey() && !session().live) missing.push('trading');
      if (on.builder && fee?.ok && compare(dec(fee.data.value) ?? ZERO, dec(on.builder.feeBps) ?? ZERO) < 0) missing.push('fee');
      if (agent.ok && !agent.data.approved) missing.push('stops');
      now.set({ is: 'known', value: { wallet: mine, missing: missing.map((what) => ({ what, words: WORDS[what] })) }, at: Date.now() });
    } finally {
      running = false;
    }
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
        if (result.kind === 'joined' || (result.kind === 'sent' && result.answer !== 'refused')) return null;
        if (result.kind === 'rejected') return { refused: 'next.wallet_rejected', words: 'You turned it down in your wallet.' };
        const detail = 'message' in result ? result.message : (result.detail ?? '');
        return { refused: ('code' in result ? result.code : null) ?? 'next.not_allowed', words: detail || 'The exchange did not take it.' };
      }
      if (what === 'fee') {
        if (!on.builder) return null;
        const { address, feeBps } = on.builder;
        const key = keys.builderApproval(mine, address, feeBps, undefined, draftId());
        return notSent(await actions.run({ kind: 'approve_builder_fee', builder: address, maxFeeBps: feeBps }, { actionKey: key }));
      }
      const asked = await venue.prepareProtectionAgent(mine);
      if (!asked.ok) return refusedAs(asked);
      return notSent(await actions.sendPrepared(asked.data));
    } finally {
      void look();
    }
  }

  return {
    now,
    status,
    acting,
    allow,
    look,
    start(): () => void {
      const stopAnswering = answerSessionKeyAsks();
      const every = setInterval(() => void look(), LOOK_MS);
      const stops = [person.watch(() => void look()), wallet.now.watch(() => void look())];
      void look();
      return () => {
        clearInterval(every);
        stopAnswering();
        for (const stop of stops) stop();
      };
    },
  };
}
