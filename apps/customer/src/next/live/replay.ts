/**
 * Live tRPC client for isolated ten-minute twin-future replays.
 * Uses an unguessable browser-tab visitor UUID so address lookups stay strictly scoped to this caller
 * and never touch any signed-in account. Public lookups run asynchronously (`replay.lookup` start/poll/cancel)
 * so large accounts never hit a fixed 5-second HTTP cutoff and can show live progress words or cancel cleanly.
 */
import { REPLAY_LOOKUP, REPLAY_OWN, REPLAY_RUN, REPLAY_SCENARIO, REPLAY_SCENARIOS } from '@intafaced/contracts/trade-replay-procedures';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Known, Live, Time } from '../plug';
import type {
  ReplayAddressResult,
  ReplayCallResult,
  ReplayDecision,
  ReplayFrom,
  ReplayHeld,
  ReplayLookupOptions,
  ReplayOwnOwner,
  ReplayPart,
  ReplayScenarioPublic,
} from '../plug/replay';
import { against as againstIt } from '../base/recorded';
import { cell, type Cell } from './cell';
import { derive, type Store } from './store';

const POLL_MS = 500;
const MAX_POLL_ERRORS = 4;

interface LookupWire {
  readonly id: string;
  readonly state: 'waiting' | 'reading' | 'done' | 'failed' | 'cancelled';
  readonly ahead: number;
  readonly phase: string;
  readonly outcome: ReplayAddressResult | null;
}

function errorWords(message: string | undefined): string {
  if (!message) return 'Could not reach the replay engine. Try again.';
  return message;
}

function wireDecision(d: ReplayDecision) {
  if (!d) return null;
  if (d.kind === 'cancel')
    return { kind: 'cancel' as const, symbol: d.symbol, orderIds: d.orderIds === 'all' ? ('all' as const) : [...d.orderIds] };
  return d;
}

function pauseUntilPoll(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function pollLookup(
  calls: {
    readonly start: () => Promise<ApiResult<{ readonly lookup: LookupWire | null }>>;
    readonly poll: () => Promise<ApiResult<{ readonly lookup: LookupWire | null }>>;
    readonly cancel: () => void;
  },
  opts?: ReplayLookupOptions,
): Promise<ReplayCallResult<ReplayAddressResult>> {
  const signal = opts?.signal;
  if (signal?.aborted) return { ok: false, words: 'Lookup was cancelled.' };
  const started = await calls.start();
  if (signal?.aborted) {
    calls.cancel();
    return { ok: false, words: 'Lookup was cancelled.' };
  }
  if (!started.ok) return { ok: false, words: errorWords(started.message) };
  let current = started.data.lookup;
  if (!current) return { ok: false, words: 'Could not start the lookup. Try again.' };
  const jobId = current.id;
  let pollErrors = 0;

  while (current.state === 'waiting' || current.state === 'reading') {
    if (current.phase) opts?.onProgress?.(current.phase);
    await pauseUntilPoll(POLL_MS, signal);
    if (signal?.aborted) {
      calls.cancel();
      return { ok: false, words: 'Lookup was cancelled.' };
    }
    const polled = await calls.poll();
    if (signal?.aborted) {
      calls.cancel();
      return { ok: false, words: 'Lookup was cancelled.' };
    }
    if (!polled.ok) {
      pollErrors += 1;
      if (pollErrors >= MAX_POLL_ERRORS) return { ok: false, words: errorWords(polled.message) };
      continue;
    }
    pollErrors = 0;
    const next = polled.data.lookup;
    if (!next || next.id !== jobId) return { ok: false, words: 'Lookup was cancelled.' };
    current = next;
  }

  if (current.state === 'cancelled') return { ok: false, words: 'Lookup was cancelled.' };
  if (current.outcome) return { ok: true, value: current.outcome };
  return { ok: false, words: 'The lookup ended without a result. Try again.' };
}

/** The exchange keeps what it found for this visitor for fifteen minutes. After this long it is asked for again. */
const BEGUN_KEPT_MS = 10 * 60_000;
/** So long the ten minutes wait for what holding on came to in them. After that they are offered without the sum. */
const HELD_MS = 2_500;
/** These say something about the account, so asking again a moment later finds the same. Everything else says that nobody could look. */
const NONE: ReadonlySet<string> = new Set(['nothing_there', 'no_window', 'too_old']);

/** A search that was begun before somebody asked. It goes on without anybody looking, and whoever asks takes it over where it stands. */
interface Begun {
  readonly key: string;
  readonly job: Promise<ReplayCallResult<ReplayAddressResult>>;
  readonly began: Cell<Time | null> & { readonly phase: Cell<string>; readonly held: Cell<ReplayHeld> };
  readonly tell: Set<(phase: string) => void>;
  phase: string;
  /** When it ended with something to show, or to say about the account. */
  endedAt: number | null;
  failed: boolean;
}
const keyOf = (from: ReplayFrom): string => ('book' in from ? `book:${from.book}` : from.address.toLowerCase());

function takeOver(begun: Begun, opts?: ReplayLookupOptions): Promise<ReplayCallResult<ReplayAddressResult>> {
  const { onProgress, signal } = opts ?? {};
  if (onProgress) {
    if (begun.phase) onProgress(begun.phase);
    begun.tell.add(onProgress);
  }
  const left = new Promise<ReplayCallResult<ReplayAddressResult>>((resolve) => {
    const go = () => resolve({ ok: false, words: 'Lookup was cancelled.' });
    if (signal?.aborted) go();
    else signal?.addEventListener('abort', go, { once: true });
  });
  return Promise.race([begun.job, left]).finally(() => {
    if (onProgress) begun.tell.delete(onProgress);
  });
}

export function createReplay(api: () => Pick<ApiClient, 'call'>, owner?: Store<ReplayOwnOwner>): ReplayPart {
  // A new client gets a new scope. Duplicating a tab must not copy a previous scenario's visitor.
  let visitor: string | undefined;
  // An older service silently drops some positions. Never pair its receipts with the new desk.
  let compatible = false;
  const updating = { ok: false as const, words: 'Replay is waiting for an updated calculation service. Try again later.' };
  const visitorToken = () => (visitor ??= crypto.randomUUID());
  let begun: Begun | null = null;
  const stands = (from: ReplayFrom): Begun | null =>
    begun?.key === keyOf(from) && !begun.failed && (begun.endedAt === null || Date.now() - begun.endedAt < BEGUN_KEPT_MS) ? begun : null;
  const ownOwner: Live<ReplayOwnOwner> | undefined = owner
    ? derive((get): Known<ReplayOwnOwner> => ({ is: 'known', value: get(owner), at: 0 }))
    : undefined;
  const search = (from: ReplayFrom, opts?: ReplayLookupOptions) => {
    const token = visitorToken();
    const startBody = 'book' in from ? { visitor: token, book: from.book } : { visitor: token, address: from.address };
    return pollLookup(
      {
        start: () => api().call(REPLAY_LOOKUP, startBody),
        poll: () => api().call(REPLAY_LOOKUP, { visitor: token }),
        cancel: () => {
          void api()
            .call(REPLAY_LOOKUP, { visitor: token, cancel: true })
            .catch(() => {});
        },
      },
      opts,
    );
  };
  /** The same run that "Do nothing" gets. Null: it didn't come, and nothing is said about it. */
  const heldThrough = async (of: ReplayScenarioPublic): Promise<ReplayHeld | null> => {
    const it = await part
      .run({ scenarioId: of.id, decisionB: againstIt(null, of.primaryMarket, of.positions.length), decisionA: null })
      .catch(() => null);
    if (!it?.ok || it.value.baseline.refused !== null) return null;
    const { startEquity: from, endEquity: to } = it.value.baseline,
      byMarket = new Map(it.value.priceByMarket?.map((one) => [one.symbol, one.pricePnlA]));
    return {
      from,
      to,
      traded: it.value.traderChangeBeforeFunding ?? null,
      closing: it.value.changed.refused === null ? it.value.differenceCents : null,
      trades: of.positions.length,
      each: of.positions.map((one) => ({ of: one, made: byMarket.get(one.symbol) ?? null })),
      way: it.value.baseline.frames.map(({ atMs, equity }) => ({ atMs, equity })),
      startMs: of.startMs,
      endMs: of.endMs,
    };
  };
  const part: ReplayPart = {
    ...(ownOwner ? { ownOwner } : {}),
    async scenarios() {
      const res = await api().call(REPLAY_SCENARIOS, {});
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      compatible = res.data.scenarios.every((s) => s.id !== 'btc-selloff-dec24' && s.id !== 'btc-eth-squeeze-dec24');
      if (!compatible) return updating;
      return { ok: true, value: res.data.scenarios };
    },
    async scenario(scenarioId) {
      if (!compatible) return updating;
      const res = await api().call(REPLAY_SCENARIO, { visitor: visitorToken(), scenarioId });
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      return { ok: true, value: res.data.scenario };
    },
    ahead(from) {
      const same = stands(from);
      if (same) return same.began;
      const one: Begun = {
        key: keyOf(from),
        began: Object.assign(cell<Time | null>(), { phase: cell<string>(), held: cell<ReplayHeld>() }),
        tell: new Set(),
        phase: '',
        endedAt: null,
        failed: false,
        job: (async (): Promise<ReplayCallResult<ReplayAddressResult>> => {
          if (!compatible) {
            const list = await part.scenarios();
            if (!list.ok) return list;
          }
          return search(from, {
            onProgress: (phase) => {
              one.phase = phase;
              one.began.phase.set({ is: 'known', value: phase, at: Date.now() });
              for (const tell of one.tell) tell(phase);
            },
          });
        })()
          .catch(() => ({ ok: false as const, words: errorWords(undefined) }))
          .then((found) => {
            one.endedAt = Date.now();
            one.failed = !found.ok || (!found.value.ok && !NONE.has(found.value.failure));
            const at = one.endedAt;
            if (!found.ok || one.failed)
              one.began.set({ is: 'unknown', why: found.ok && !found.value.ok ? found.value.words : found.ok ? '' : found.words });
            else if (!found.value.ok) one.began.set({ is: 'known', value: null, at });
            else {
              const { startMs } = found.value.scenario;
              // Whoever asked for them has them already. Only the sentence that offers them waits, so that it doesn't change under somebody's eyes.
              void Promise.race([heldThrough(found.value.scenario), pauseUntilPoll(HELD_MS)]).then((held) => {
                one.began.held.set(held ? { is: 'known', value: held, at } : { is: 'unknown', why: '' });
                one.began.set({ is: 'known', value: startMs, at });
              });
            }
            return found;
          }),
      };
      begun = one;
      return one.began;
    },
    async fromAddress(from, opts) {
      const same = opts?.anew ? null : stands(from);
      if (same) return takeOver(same, opts);
      if (!compatible) return updating;
      return search(from, opts);
    },
    async ownAccount(opts) {
      if (!compatible) return updating;
      const activeOwner = owner?.read().address ?? null;
      const trade = opts?.trade;
      if (!activeOwner) {
        return {
          ok: true,
          value: {
            ok: false,
            failure: 'nothing_there',
            words: trade
              ? 'Sign in with your play-money account to replay this trade.'
              : 'Sign in with a play-money account and hold a perpetual trade for ten complete minutes to replay your own trades.',
          },
        };
      }
      const wireTrade = trade
        ? {
            symbol: trade.market,
            openedAt: Math.trunc(trade.openedAt),
            closedAt: Math.trunc(trade.closedAt),
          }
        : undefined;
      if (
        wireTrade &&
        (!wireTrade.symbol ||
          !Number.isSafeInteger(wireTrade.openedAt) ||
          !Number.isSafeInteger(wireTrade.closedAt) ||
          wireTrade.openedAt < 0 ||
          wireTrade.closedAt < wireTrade.openedAt)
      ) {
        return { ok: false, words: 'That trade’s time range is not valid for replay.' };
      }
      const token = visitorToken();
      const olderTradeWords =
        'Single-trade replay is waiting for an updated service. Try again shortly, or open your costliest ten minutes.';
      const res = await pollLookup(
        {
          start: async () => {
            const started = await api().call(REPLAY_OWN, {
              visitor: token,
              owner: activeOwner,
              start: true,
              ...(wireTrade ? { trade: wireTrade } : {}),
            });
            if (!started.ok && wireTrade) {
              const olderRejection = started.status === 400 || /unrecognized|invalid input|trade/i.test(started.message ?? '');
              if (olderRejection) return { ...started, message: olderTradeWords };
            }
            return started;
          },
          poll: () => api().call(REPLAY_OWN, { visitor: token, owner: activeOwner }),
          cancel: () => {
            void api()
              .call(REPLAY_OWN, { visitor: token, owner: activeOwner, cancel: true })
              .catch(() => {});
          },
        },
        opts,
      );
      if (wireTrade && res.ok && res.value.ok) {
        const sc = res.value.scenario;
        const firstFullMin = Math.floor(wireTrade.openedAt / 60_000) * 60_000 + 60_000;
        const lastOpenMin = Math.floor(wireTrade.closedAt / 60_000) * 60_000;
        const holdsMarket = sc.positions.some((p) => p.symbol === wireTrade.symbol || p.symbol === `${wireTrade.symbol}-PERP`);
        if (sc.tradeScoped !== true || sc.startMs < firstFullMin || sc.startMs > lastOpenMin || !holdsMarket) {
          return { ok: false, words: olderTradeWords };
        }
      }
      return res;
    },
    async run({ scenarioId, decisionB, decisionA }) {
      if (!compatible) return updating;
      const res = await api().call(REPLAY_RUN, {
        visitor: visitorToken(),
        scenarioId,
        decisionB: wireDecision(decisionB),
        ...(decisionA !== undefined ? { decisionA: wireDecision(decisionA) } : {}),
      });
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      return { ok: true, value: res.data };
    },
  };
  return part;
}
