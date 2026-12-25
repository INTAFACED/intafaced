/**
 * Live tRPC client for isolated ten-minute twin-future replays.
 * Uses an unguessable browser-tab visitor UUID so address lookups stay strictly scoped to this caller
 * and never touch any signed-in account.
 */
import { REPLAY_FROM_ADDRESS, REPLAY_RUN, REPLAY_SCENARIO, REPLAY_SCENARIOS } from '@intafaced/contracts/trade-replay-procedures';
import type { ApiClient } from '../../shared/api';
import type { ReplayDecision, ReplayPart } from '../plug/replay';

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

export function createReplay(api: () => ApiClient): ReplayPart {
  // A new client gets a new scope. Duplicating a tab must not copy a previous scenario's visitor.
  let visitor: string | undefined;
  const visitorToken = () => (visitor ??= crypto.randomUUID());
  return {
    async scenarios() {
      const res = await api().call(REPLAY_SCENARIOS, {});
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      return { ok: true, value: res.data.scenarios };
    },
    async scenario(scenarioId) {
      const res = await api().call(REPLAY_SCENARIO, { visitor: visitorToken(), scenarioId });
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      return { ok: true, value: res.data.scenario };
    },
    async fromAddress(from) {
      const body = 'book' in from ? { visitor: visitorToken(), book: from.book } : { visitor: visitorToken(), address: from.address };
      const res = await api().call(REPLAY_FROM_ADDRESS, body);
      if (!res.ok) return { ok: false, words: errorWords(res.message) };
      return { ok: true, value: res.data };
    },
    async run({ scenarioId, decisionB, decisionA }) {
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
