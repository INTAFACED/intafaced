import { useCallback, useState } from 'react';
import { useSettledRead } from '../../../shared/settled-read';
import type { Draft, Preview, TradeApi } from '../../../features/trade/trade-api';
import type { RefusalContext } from '../../../data';
import { failureOf, previewFailure, previewIsOrderable, type Failure } from './preview';

/** What the server's preview said about the order as it stands in the form (advisory: Review asks again). */
export type Live =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; preview: Preview }
  | { state: 'blocked'; failure: Failure }
  | { state: 'error' };

const LIVE_PREVIEW_DELAY_MS = 600;

/**
 * Ask the service whether the order in the form can go, 600 ms after the person stops typing, and only for an order
 * the client-side rules already accept. The answer gates the Buy/Sell button and carries the refusal words. It is a
 * read: it never sends an order. A stale answer (the form changed meanwhile) is dropped.
 */
export function useLivePreview(
  api: TradeApi,
  draft: Draft | null,
  key: string,
  context: RefusalContext,
  onRequest: () => void,
  /** The market's tick, so a refusal that names prices reads them on it. */
  tickSize?: string,
): { live: Live; retry: () => void } {
  const [nonce, setNonce] = useState(0);
  // The key stands for every field of the draft; whether there is a draft to ask about is read when the key changes.
  const asking = `${key}:${nonce}`;
  const [asked, setAsked] = useState({ asking, draft: draft !== null });
  if (asked.asking !== asking) setAsked({ asking, draft: draft !== null });
  const hasDraft = asked.asking === asking ? asked.draft : draft !== null;
  const answer = useSettledRead<Live>(hasDraft ? asking : null, LIVE_PREVIEW_DELAY_MS, async () => {
    // A draft gone by the time the form settles (the review opened) is never asked about.
    if (!draft) return new Promise<Live>(() => {});
    onRequest();
    const result = await api.preview(draft);
    if (!result.ok)
      return result.reason === 'unauthorized' || result.code
        ? { state: 'blocked', failure: failureOf(result, context) }
        : { state: 'error' };
    if (previewIsOrderable(result.data)) return { state: 'ok', preview: result.data };
    return { state: 'blocked', failure: previewFailure(result.data, context, tickSize) };
  });
  const live: Live = answer === null ? { state: 'idle' } : answer === 'loading' ? { state: 'checking' } : answer;

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { live, retry };
}
