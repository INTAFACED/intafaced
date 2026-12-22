import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useInterval, useMediaQuery, useTimeout } from '../../../../shared/outside';
import { outcomeText } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { useBalance } from './desk-view';
import { dismissHeld, heldCloses, holdWaits, subscribeHeldCloses, type HeldClose } from './hold-close';
import { KeyHint } from './KeyHint';
import { positionKeysCopy } from './position-keys-copy';
import { useHoldKey } from './use-hold-key';
import '../perps/position-keys.css';

const HALFWAY_MS = 325;
const TOLD_MS = 4_000;
const READ_AGAIN_MS = 5_000;
const NONE: readonly HeldClose[] = [];

export type WhyNotHeld = 'off' | 'settings' | 'session' | 'old' | 'limit' | 'small' | 'custom' | 'asked';

export const useHeldCloses = () => useSyncExternalStore(subscribeHeldCloses, heldCloses, () => NONE);

const closedWhole = ({ said }: HeldClose) => said.kind === 'closed' && parseAmount(said.filled) === parseAmount(said.asked);

function useHeldWords(): (held: HeldClose) => string {
  const { t } = positionKeysCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const shown = useBalance();
  return ({ asset, said }) => {
    const of = (value: string) => `${shown(displayAmount(value))} ${asset}`;
    if (said.kind === 'sending') return t('Sending');
    if (said.kind === 'checking') return t('Checking');
    if (said.kind === 'unsent') return t(`Unsent ${said.why}`);
    if (said.kind === 'refused') return t('Refused', { reason: outcomeText(v, said.answer) });
    if (said.kind === 'unanswered') return t('Unanswered', { asked: of(said.asked) });
    const filled = parseAmount(said.filled);
    if (filled === 0n) return t('Closed none', { left: of(said.left) });
    if (parseAmount(said.left) === 0n) return t('Closed all', { filled: of(said.filled) });
    return filled === parseAmount(said.asked)
      ? t('Closed some', { filled: of(said.filled), left: of(said.left) })
      : t('Closed part', { filled: of(said.filled), asked: of(said.asked), left: of(said.left) });
  };
}

function HeldReceipt({ held, named = false }: { held: HeldClose; named?: boolean }) {
  const { t } = positionKeysCopy.useCopy();
  const words = useHeldWords()(held);
  const text = named ? t('Named', { symbol: held.symbol, text: words }) : words;
  useTimeout(() => dismissHeld(held), closedWhole(held) ? TOLD_MS : null, held);
  const { said } = held;
  useInterval(() => said.kind === 'unanswered' && void said.readAgain(), said.kind === 'unanswered' ? READ_AGAIN_MS : null);
  if (said.kind === 'sending' || said.kind === 'checking') return <p>{text}</p>;
  return (
    <>
      <p>{text}</p>
      {said.kind === 'unanswered' ? (
        <>
          <p className="pd-key-hint-quiet">{t('Ask again note')}</p>
          <Button size="sm" onClick={() => void said.askAgain()}>
            {t('Ask again')}
          </Button>
        </>
      ) : closedWhole(held) ? null : (
        <Button size="sm" onClick={() => dismissHeld(held)}>
          {t('Dismiss')}
        </Button>
      )}
    </>
  );
}

export function HeldClosesSaid({ owner, symbols }: { owner: string; symbols: readonly string[] }) {
  const { t } = positionKeysCopy.useCopy();
  const words = useHeldWords();
  const mine = useHeldCloses().filter((one) => one.owner.toLowerCase() === owner.toLowerCase());
  const told = mine.filter(({ said }) => said.kind !== 'sending' && said.kind !== 'checking');
  const gone = mine.filter(({ symbol }) => !symbols.includes(symbol));
  const head = useRef<HTMLSpanElement | null>(null);
  return (
    <span className="pd-held-said" ref={head}>
      <span className="sr-only" role="status" data-testid="held-close-said">
        {told.map((one) => t('Named', { symbol: one.symbol, text: words(one) })).join(' ')}
      </span>
      {gone.length > 0 ? (
        <KeyHint anchor={head} testId="held-close-receipt" tone={gone.every(closedWhole) ? undefined : 'warn'}>
          {gone.map((one) => (
            <HeldReceipt key={one.symbol} held={one} named />
          ))}
        </KeyHint>
      ) : null}
    </span>
  );
}

export function HoldKey({
  words,
  name = words,
  about,
  amount,
  why,
  what,
  disabled,
  held,
  onPress,
  onHold,
}: {
  words: string;
  name?: string;
  about: string;
  amount: string;
  why: WhyNotHeld | null;
  what: string;
  disabled: boolean;
  held: { readonly here: HeldClose | null; readonly waits: boolean };
  onPress: () => void;
  onHold: () => void;
}) {
  const { t } = positionKeysCopy.useCopy();
  const still = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [near, setNear] = useState(false);
  const [halfway, setHalfway] = useState<string | null>(null);
  const note = useId();
  const stopped = disabled || held.waits;
  const can = why === null && !stopped;
  const { holding, cancelled, keyProps } = useHoldKey({
    can,
    what,
    onPress: () => {
      if (!stopped) onPress();
    },
    onHold,
  });
  useTimeout(() => setHalfway(what), holding && still ? HALFWAY_MS : null);
  const rest = why === null ? t('Can hold', { amount }) : t('Review only', { reason: t(`Why ${why}`) });
  const hint = holding ? (
    <>
      <p>{still ? `${t(halfway === what ? 'Hold still half' : 'Hold still')} · ${amount}` : t('Hold now', { amount })}</p>
      <p className="pd-key-hint-quiet">{t('Release')}</p>
    </>
  ) : held.here ? (
    <HeldReceipt held={held.here} />
  ) : cancelled ? (
    <p role="status">{t('Cancelled')}</p>
  ) : near && !stopped ? (
    <p>{rest}</p>
  ) : null;
  const { onBlur, onPointerLeave, onPointerDown, ...presses } = keyProps;
  return (
    <span className="pd-hold">
      <Button
        tone="secondary"
        size="sm"
        className="pd-row-key pd-hold-key"
        aria-label={name}
        aria-describedby={note}
        disabled={disabled}
        aria-disabled={held.waits || undefined}
        data-hold={can ? 'can' : 'review'}
        data-holding={holding || undefined}
        {...presses}
        onPointerDown={(e) => {
          setHalfway(null);
          onPointerDown(e);
        }}
        onPointerEnter={(e) => setNear(e.pointerType !== 'touch')}
        onPointerLeave={() => {
          setNear(false);
          onPointerLeave();
        }}
        onFocus={(e) => setNear(e.currentTarget.matches(':focus-visible'))}
        onBlur={(e) => {
          setNear(false);
          onBlur(e);
        }}
      >
        <span className="pd-hold-words">{words}</span>
      </Button>
      <span id={note} hidden>
        {about}. {rest}
      </span>
      {hint ? (
        <KeyHint
          anchor={keyProps.ref}
          testId="hold-hint"
          tone={held.here && !holding && !closedWhole(held.here) && holdWaits(held.here) === false ? 'warn' : undefined}
        >
          {hint}
        </KeyHint>
      ) : null}
    </span>
  );
}
