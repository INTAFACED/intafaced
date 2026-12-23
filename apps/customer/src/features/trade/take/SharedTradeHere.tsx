import { Suspense, useSyncExternalStore } from 'react';
import { lazyPart } from '../../../shared/lazy-room';
import { sharedTradeCode, subscribeSharedTrade } from '../../../shared/shared-trade';
import type { DeskParts } from '../screen/futures/desk-parts';

const TakenTrade = lazyPart(() => import('./TakenTrade').then((m) => ({ default: m.TakenTrade })));

/** The trade of the link this desk was opened with, until the reader closes it or takes it. */
export function SharedTradeHere({ parts }: { parts: DeskParts }) {
  const code = useSyncExternalStore(subscribeSharedTrade, sharedTradeCode, () => null);
  if (code === null) return null;
  return (
    <Suspense fallback={null}>
      <TakenTrade code={code} parts={parts} />
    </Suspense>
  );
}
