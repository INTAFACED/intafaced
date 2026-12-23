import { useRef, type ReactNode } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { displayAmount } from '../../../../shared/money';
import { useTimeout } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';

const TYPING_ENDS_MS = 350;
/** A dialog puts the focus where this attribute says when it opens; React itself never writes it. */
const startHere = (field: HTMLInputElement | null) => field?.setAttribute('autofocus', '');

/** The amount risked, inside the review it sized. A new amount works the size out again and reads the review again. */
export function PointedRisk({
  asset,
  value,
  reviewed,
  fresh,
  says,
  onType,
  onAsk,
}: {
  asset: string;
  value: string;
  reviewed: string;
  /** Not touched yet: the first key typed replaces the amount. */
  fresh: boolean;
  /** What a percentage of the account comes to. */
  says: string | null;
  onType: (risk: string) => void;
  onAsk: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const met = useRef(false);
  const pending = value.trim() !== reviewed.trim();
  useTimeout(onAsk, pending ? TYPING_ENDS_MS : null, value);
  return (
    <Field
      label={t('Risk amount', { asset })}
      hint={pending ? undefined : (says ?? undefined)}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      ref={startHere}
      data-testid="pointed-risk"
      data-fresh={fresh || undefined}
      value={value}
      onFocus={(event) => {
        if (met.current) return;
        met.current = true;
        if (fresh) event.currentTarget.select();
        else event.currentTarget.setSelectionRange(value.length, value.length);
      }}
      onChange={(event) => onType(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !pending) return;
        event.preventDefault();
        onAsk();
      }}
    />
  );
}

/** The review a pointed stop asked for, when there is no order to review: it says why, and the amount can be changed here. */
export function PointedRefusal({
  does,
  stop,
  asset,
  risk,
  why,
  code,
  onClose,
}: {
  does: string;
  stop: string;
  asset: string;
  risk: ReactNode;
  why: string;
  code: string | null;
  onClose: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const { t: ui, languageFor } = uiCopy.useCopy();
  return (
    <Sheet
      open
      title={t('Review does', { does })}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={languageFor('closeDialog')}
    >
      <div data-testid="pointed-refusal" className="lt-stack">
        <dl className="lt-kv">
          <div>
            <dt>{v('type_stop_loss')}</dt>
            <dd className="lt-num" data-line="stop" data-value={stop}>
              {displayAmount(stop)} {asset}
            </dd>
          </div>
        </dl>
        {risk}
        <p className="lt-note lt-note-bad" role="alert" data-code={code ?? undefined}>
          {why}
        </p>
        <div className="lt-row">
          <Button tone="secondary" onClick={onClose}>
            {v('Close review')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
