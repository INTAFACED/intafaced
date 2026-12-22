import { useOnDesk } from '../summit/on-desk';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button } from '@intafaced/ui/lit';
import { futuresVenueCopy } from './venue-copy';
import { WhyKey } from './WhyKey';
import { flattenHowWords } from './flatten-words';
import { FlattenLegs, FlattenVerdictLine } from './FlattenResult';
import { FlattenReviewSheet } from './FlattenReviewSheet';
import { useFlatten, type FlattenDoor } from './use-flatten';

const FLATTEN_HOLD_MS = 650;

export interface FlattenHoldHandle {
  start(symbol: string): void;
  stop(): void;
}

export function FlattenHold({ handle, ...door }: FlattenDoor & { handle?: Ref<FlattenHoldHandle> }) {
  const { positions, orders, markets, closeSlippageBps, venueName } = door;
  const { t } = futuresVenueCopy.useCopy();
  const compact = useOnDesk();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  const { review, legs, verdict, busy, running, scoped, sessionSigns, retry } = useFlatten(door);
  const unread = positions === null;
  const anything = unread || positions.length > 0 || orders.length > 0;

  const beginHold = (only: string | null) => {
    if (running.current || timer.current || positions === null || review.shown || review.stage !== 'idle') return;
    if (only === null ? !anything : !positions.some((p) => p.symbol === only) && !orders.some((o) => o.symbol === only)) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      void review.open({ only, retry: null });
    }, FLATTEN_HOLD_MS);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const pct = closeSlippageBps === null ? null : String(closeSlippageBps / 100);
  useImperativeHandle(handle, () => ({
    start(symbol: string) {
      if (symbol) beginHold(symbol);
    },
    stop,
  }));
  if (!anything && legs.length === 0 && !review.shown) return null;
  const how = (
    <>
      {compact && pct === null && positions !== null && positions.length > 0 ? (
        <>
          {orders.length > 0
            ? t('Flatten scope', {
                orders: t('Flatten open orders', { count: orders.length }),
                positions: t('Flatten positions', { count: positions.length }),
              })
            : t('Flatten scope positions', { positions: t('Flatten positions', { count: positions.length }) })}{' '}
          {t('Flatten limit unknown')} {t('Flatten review nothing new')}
        </>
      ) : (
        flattenHowWords({ t }, orders.length, positions?.length ?? 0, pct)
      )}
      {anything ? ` ${sessionSigns ? t('Flatten session signs') : t('Flatten wallet signs')}` : null}
    </>
  );
  const holdKey = (
    <Button
      tone="secondary"
      size={compact ? 'sm' : undefined}
      className="xd-hold"
      data-holding={holding || undefined}
      aria-disabled={busy || !anything || unread || undefined}
      aria-describedby="venue-flatten-how"
      onPointerDown={() => beginHold(null)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          beginHold(null);
        }
      }}
      onKeyUp={stop}
    >
      {busy ? t('Flattening') : t('Flatten')}
    </Button>
  );
  return (
    <div className={compact ? 'ac-flatten' : 'xd-flatten'} data-testid="venue-flatten">
      {compact ? (
        <div className="ac-flatten-line">
          {holdKey}
          {unread || !anything ? null : <WhyKey label={t('What flatten does')}>{how}</WhyKey>}
        </div>
      ) : (
        holdKey
      )}
      {compact && !unread && anything ? <p className="ac-note">{t('Hold to review')}</p> : null}
      {review.shown ? (
        <FlattenReviewSheet review={review} shown={review.shown} markets={markets} sessionSigns={sessionSigns} venueName={venueName} />
      ) : null}
      {review.stage === 'reading' ? (
        <p className="lt-quiet" role="status" data-testid="venue-flatten-reading">
          {t('Flatten reading')}
        </p>
      ) : null}
      {review.problem && !review.shown ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-flatten-problem">
          {review.problem}
        </p>
      ) : null}
      <FlattenVerdictLine verdict={verdict} legs={legs} scoped={scoped} venueName={venueName} />
      <span id="venue-flatten-how" className={!compact ? 'xd-risk-note' : unread || !anything ? 'ac-note' : 'lit-sr'}>
        {unread ? t('Flatten unread') : how}
      </span>
      <FlattenLegs legs={legs} markets={markets} pct={pct} busy={busy} retry={retry} />
    </div>
  );
}
