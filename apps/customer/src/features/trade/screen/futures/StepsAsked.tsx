import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { dec, str } from '../../../../data/decimal';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueFill, VenueMarket, VenueUp } from '../../venue-api';
import { amountAtStep, priceAtTick } from '../../venue/own-step';
import { AsOfLine, useVenueAccount, useVenueActions, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { SessionFirst, SessionFirstSheet, useSessionFirst } from '../../venue/VenueSession';
import { useBalance } from './desk-view';
import { feeBasis, netAt, samePrice } from './exit-figures';
import { signedMoney } from './signed-money';
import { stepsCopy } from './steps-copy';
import type { StepsAsk, StepsPlan } from './steps-plan';
import { wayOn, type Stands, type StepsNow, type StepState } from './steps-run';
import { useSteps } from './use-steps';
import '../perps/steps.css';

interface StepsPlace {
  readonly ask: StepsAsk;
  readonly market: VenueMarket;
  readonly status: VenueUp;
  readonly owner: string;
  readonly onClose: () => void;
}

export function StepsAsked(place: StepsPlace) {
  const needsSession = useSessionFirst();
  const [ready, setReady] = useState(!needsSession);
  if (!ready) return <SessionFirstSheet onLive={() => setReady(true)} onClose={place.onClose} />;
  return <StepsReview {...place} />;
}

const heldKeyPressesNothing = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

const NO_FILLS: readonly VenueFill[] = [];
const MARKS = { done: '✓', unknown: '?', checking: '…', doing: '…' } as const;
const markOf = (state: StepState, number: number) =>
  typeof state === 'object' ? '!' : state === 'none' || state === 'waiting' ? String(number) : MARKS[state];

function StepsReview({ ask, market, status, owner, onClose }: StepsPlace) {
  const { t } = stepsCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const sessionFirst = useSessionFirst();
  const fills = account.fills.data?.value ?? NO_FILLS;
  const { review, going, finish, reviewRest } = useSteps({ owner, market, status, run, fills, onDone: account.reload });
  useWhenSet(true, () => void review.open(ask));
  const plan = going?.plan ?? review.shown ?? review.leaving;
  const now = going?.now ?? null;
  const working = review.stage === 'sending' || now?.working === true;
  const close = () => {
    if (working) return;
    review.close();
    onClose();
  };
  const side = plan?.position.side ?? ask.side;
  const title = t('Title', { symbol: ask.symbol, side: side ? word(v, 'side', side).toLowerCase() : '' }).trim();
  const on = now ? wayOn(now) : null;
  const count = plan ? [plan.close, plan.stop, plan.target].filter(Boolean).length : 0;
  const confirm = count === 1 ? t('Confirm one') : count === 2 ? t('Confirm two') : t('Confirm three');
  const back = (words: string) => (
    <Button tone="secondary" data-autofocus="" disabled={working} onKeyDown={heldKeyPressesNothing} onClick={close}>
      {words}
    </Button>
  );
  const footer = !plan ? (
    back(t('Back'))
  ) : now || review.stage === 'sending' ? (
    <>
      {back(t('Done'))}
      {on?.how === 'finish' ? (
        <Button tone="primary" onKeyDown={heldKeyPressesNothing} onClick={finish}>
          {t(`Finish ${on.step}`)}
        </Button>
      ) : on ? (
        <Button tone="primary" onKeyDown={heldKeyPressesNothing} onClick={reviewRest}>
          {t('Review rest')}
        </Button>
      ) : null}
    </>
  ) : (
    <>
      {back(t('Back'))}
      {sessionFirst ? null : (
        <Button
          tone="primary"
          busy={review.stage === 'checking'}
          disabled={!review.armed}
          onKeyDown={heldKeyPressesNothing}
          onClick={() => void review.confirm()}
        >
          {confirm}
        </Button>
      )}
    </>
  );
  return (
    <Sheet open title={title} onClose={close} closeButton={false} testId="venue-steps" footer={footer}>
      <div className="lt-stack">
        {review.changed && !now ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
            {v('Review changed')}
          </p>
        ) : null}
        {review.problem && !now ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="steps-problem">
            {review.problem}
          </p>
        ) : null}
        {plan ? (
          <>
            <StepRows plan={plan} now={now} fills={going?.fills ?? fills} status={status} />
            {now?.stands ? <StandsLine plan={plan} stands={now.stands} /> : null}
            {on?.step === 'close' && now?.close === 'unknown' ? <p className="lt-hint">{t('Same order again')}</p> : null}
            {now ? null : (
              <>
                <SessionFirst />
                <p className="lt-hint">{t('Order')}</p>
                <AsOfLine asOf={plan.readAt} />
              </>
            )}
          </>
        ) : review.problem ? null : (
          <p className="lt-quiet" role="status">
            {t('Reading')}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function StandsLine({ plan, stands }: { plan: StepsPlan; stands: Stands | 'unknown' }) {
  const { t } = stepsCopy.useCopy();
  const shown = useBalance();
  if (stands === 'unknown')
    return (
      <p className="pd-steps-stand" role="status" data-testid="steps-stand" data-tone="warn">
        {t('Protection unknown')}
      </p>
    );
  const asset = plan.market.baseAsset;
  const words = {
    size: shown(displayAmount(stands.size)),
    asset,
    price: stands.stops.map((price) => displayAmount(price)).join(', '),
    covers: shown(displayAmount(stands.covers)),
  };
  const text =
    parseAmount(stands.size) === 0n
      ? t('All closed')
      : stands.covers === null
        ? t('No stop', words)
        : stands.stops.length > 1
          ? t('Several cover', words)
          : t(stands.whole ? 'Covers all' : 'Covers some', words);
  return (
    <p className="pd-steps-stand" role="status" data-testid="steps-stand" data-tone={stands.whole ? undefined : 'warn'}>
      {text}
    </p>
  );
}

function StepRows({
  plan,
  now,
  fills,
  status,
}: {
  plan: StepsPlan;
  now: StepsNow | null;
  fills: readonly VenueFill[];
  status: Pick<VenueUp, 'builder'>;
}) {
  const { t } = stepsCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const shown = useBalance();
  const { position, market, close, stop, target, stopsNow } = plan;
  const asset = market.baseAsset;
  const price = (value: string) => `${displayAmount(value)} ${market.quoteAsset}`;
  const size = (value: string) => ({ size: shown(displayAmount(value)), asset });
  const left = now?.filled ? formatAmount(parseAmount(position.size) - parseAmount(now.filled)) : plan.left;
  const fees = close?.quote && 'fees' in close.quote ? feeOf(close.quote.fees) : null;
  const result = close
    ? netAt(position, position.markPrice, feeBasis(position, fills, market, status), { size: close.intent.amount, before: '0' })
    : null;
  const rows: ReactNode[] = [];
  const row = (key: 'close' | 'stop' | 'target', name: string, body: ReactNode, words: { done: string; doing: string; not: string }) => {
    const state = now?.[key] ?? 'waiting';
    const old = key === 'stop' && state === 'done' ? (now?.old ?? 'none') : 'none';
    const shownState = old === 'none' || old === 'done' ? state : old;
    const says = !now
      ? null
      : typeof state === 'object'
        ? words.not
        : typeof old === 'object'
          ? t('Old still rests')
          : old === 'doing'
            ? t('Leaving old')
            : state === 'waiting'
              ? t(now.working ? 'Waiting' : 'Not started')
              : state === 'done'
                ? words.done
                : state === 'unknown'
                  ? t('No answer')
                  : state === 'checking'
                    ? t('Checking')
                    : words.doing;
    const why = typeof shownState === 'object' ? shownState.refused : null;
    rows.push(
      <li key={key} data-step={key} data-state={typeof shownState === 'object' ? 'refused' : shownState}>
        <span className="pd-steps-mark" aria-hidden="true">
          {now ? markOf(shownState, rows.length + 1) : rows.length + 1}
        </span>
        <div className="pd-steps-name">
          <strong>{name}</strong>
          {says ? <span role="status">{says}</span> : null}
        </div>
        {why ? (
          <p className="pd-steps-why" role="alert">
            {why}
          </p>
        ) : null}
        <div className="pd-steps-detail">{body}</div>
      </li>,
    );
  };
  if (close)
    row(
      'close',
      close.percent === 50 ? t('Close half') : t('Close part', { percent: String(close.percent) }),
      <>
        <p data-line="close-size" data-value={close.intent.amount}>
          <span>{t(close.intent.side === 'sell' ? 'Sell at market' : 'Buy at market', size(close.intent.amount))}</span>
          <b>{t('Left', size(left))}</b>
        </p>
        <Line name={t('Result')} line="result">
          {result === null ? v('Not known') : `${shown(signedMoney(result))} ${market.quoteAsset}`}
        </Line>
        <Line name={t('Fees')} line="fees">
          {fees ? `${shown(amountAtStep(fees.amount, fees.asset))} ${fees.asset}` : v('Not known')}
        </Line>
        <Line name={t('Worst')} line="worst-price">
          {price(close.intent.price)}
        </Line>
      </>,
      {
        done:
          now?.filled && samePrice(now.filled, close.intent.amount)
            ? t('Closed', size(now.filled))
            : t('Closed part', { ...size(now?.filled ?? '0'), asked: shown(displayAmount(close.intent.amount)) }),
        doing: t('Closing'),
        not: t('Not closed'),
      },
    );
  if (stop)
    row(
      'stop',
      stop.entry === null ? t('Stop at', { price: displayAmount(stop.trigger) }) : t('Stop to entry'),
      stop.standing ? (
        <p>{t('Already there')}</p>
      ) : (
        <>
          <Line name={t(`${now ? 'Old' : 'Current'} ${stopsNow.length > 1 ? 'stops' : 'stop'}`)} line="current-stop">
            {stopsNow.length > 0 ? stopsNow.map((one) => displayAmount(one)).join(', ') : t('No stop now')}
          </Line>
          <Line name={t(stop.entry === null ? 'New stop plain' : 'New stop')} line="new-stop">
            {price(stop.trigger)}
          </Line>
          {stop.entry !== null && !samePrice(stop.entry, stop.trigger) ? (
            <Line name={t('Entry')} line="entry">
              {priceAtTick(stop.entry, market.tickSize)} {market.quoteAsset}
            </Line>
          ) : null}
          <p>{t(close ? 'On what is left' : 'On all of it', size(left))}</p>
          <p>{t('Mark and market')}</p>
          {plan.leaves.length > 0 && !now ? <p>{t('Old stays')}</p> : null}
          {plan.engineStays ? <p>{t('Engine stays')}</p> : null}
        </>
      ),
      {
        done: stop.standing ? '' : t('Stop placed', { price: displayAmount(stop.trigger) }),
        doing: t('Placing stop'),
        not: t('Not placed'),
      },
    );
  if (target)
    row(
      'target',
      t('Target at', { price: displayAmount(target.trigger) }),
      <p>{t(close ? 'On what is left' : 'On all of it', size(left))}</p>,
      { done: t('Target placed', { price: displayAmount(target.trigger) }), doing: t('Placing target'), not: t('Not placed') },
    );
  return (
    <div className="pd-steps">
      <p className="pd-steps-size">{t(now ? 'Size before' : 'Size now', size(position.size))}</p>
      <ol>{rows}</ol>
      {plan.targetsStay && !now ? <p className="lt-hint">{t('Targets stay')}</p> : null}
    </div>
  );
}

function Line({ name, line, children }: { name: string; line: string; children: ReactNode }) {
  return (
    <p data-line={line}>
      <span>{name}</span>
      <b>{children}</b>
    </p>
  );
}

function feeOf({
  venueFee,
  builderFee,
}: Extract<NonNullable<NonNullable<StepsPlan['close']>['quote']>, { fees: unknown }>['fees']): { amount: string; asset: string } | null {
  if (!venueFee.known || !builderFee.known || venueFee.value.asset !== builderFee.value.asset) return null;
  const [a, b] = [dec(venueFee.value.amount), dec(builderFee.value.amount)];
  return a === null || b === null ? null : { amount: str(a + b), asset: venueFee.value.asset };
}
