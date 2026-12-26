/**
 * Live tRPC client for isolated ten-minute twin-future replays.
 * Uses an unguessable browser-tab visitor UUID so address lookups stay strictly scoped to this caller
 * and never touch any signed-in account. Public lookups run asynchronously (`replay.lookup` start/poll/cancel)
 * so large accounts never hit a fixed 5-second HTTP cutoff and can show live progress words or cancel cleanly.
 */
import { REPLAY_LOOKUP, REPLAY_RUN, REPLAY_SCENARIO, REPLAY_SCENARIOS } from '@intafaced/contracts/trade-replay-procedures';
import type { ApiClient } from '../../shared/api';
import type { ReplayDecision, ReplayPart } from '../plug/replay';

const POLL_MS = 500;
const MAX_POLL_ERRORS = 4;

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

export function createReplay(api: () => ApiClient): ReplayPart {
  // A new client gets a new scope. Duplicating a tab must not copy a previous scenario's visitor.
  let visitor: string | undefined;
  // An older service silently drops some positions. Never pair its receipts with the new desk.
  let compatible = false;
  const updating = { ok: false as const, words: 'Replay is waiting for an updated calculation service. Try again later.' };
  const visitorToken = () => (visitor ??= crypto.randomUUID());
  return {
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
    async fromAddress(from, opts) {
      if (!compatible) return updating;
      const signal = opts?.signal;
      if (signal?.aborted) return { ok: false, words: 'Lookup was cancelled.' };
      const token = visitorToken();
      const cancelServer = () => {
        void api()
          .call(REPLAY_LOOKUP, { visitor: token, cancel: true })
          .catch(() => {});
      };
      const startBody = 'book' in from ? { visitor: token, book: from.book } : { visitor: token, address: from.address };
      const started = await api().call(REPLAY_LOOKUP, startBody);
      if (signal?.aborted) {
        cancelServer();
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
          cancelServer();
          return { ok: false, words: 'Lookup was cancelled.' };
        }
        const polled = await api().call(REPLAY_LOOKUP, { visitor: token });
        if (signal?.aborted) {
          cancelServer();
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
}
