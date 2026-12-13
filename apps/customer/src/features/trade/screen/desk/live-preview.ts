import { useCallback, useState } from 'react';
import { useSettledRead } from '../../../../shared/settled-read';
import type { Draft, Preview, TradeApi } from '../../trade-api';
import type { RefusalContext } from '../../../../data';
import { failureOf, previewFailure, previewIsOrderable, type Failure } from './preview';

export type Live =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; preview: Preview }
  | { state: 'blocked'; failure: Failure }
  | { state: 'error' };

const LIVE_PREVIEW_DELAY_MS = 600;

export function useLivePreview(
  api: TradeApi,
  draft: Draft | null,
  key: string,
  context: RefusalContext,
  onRequest: () => void,
  tickSize?: string,
): { live: Live; retry: () => void } {
  const [nonce, setNonce] = useState(0);
  const asking = `${key}:${nonce}`;
  const [asked, setAsked] = useState({ asking, draft: draft !== null });
  if (asked.asking !== asking) setAsked({ asking, draft: draft !== null });
  const hasDraft = asked.asking === asking ? asked.draft : draft !== null;
  const answer = useSettledRead<Live>(hasDraft ? asking : null, LIVE_PREVIEW_DELAY_MS, async () => {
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
