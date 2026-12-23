import { useRef, useState, type ReactNode } from 'react';
import { Button, Field, Radio } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { useReveal } from '../../../../shared/reveal';
import { leverageFieldId } from './leverage-field';
import { draftId, keys, leverageBpsOf, leverageTimes, type VenueMarginMode, type VenueMarket } from '../../venue-api';
import { OutcomeLine, VENUE_POLL_MS, keepsDraft, useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { amountAtStep } from '../../venue/own-step';
import { venueCopy } from '../../venue/venue-copy';
import { useLeverageReview, type LeverageAsk } from './leverage-review';
import { futuresVenueCopy } from './venue-copy';
import { deskName } from '../../venue/desk-name';

const MODES: readonly VenueMarginMode[] = ['isolated', 'cross'];

export interface LeverageDraft {
  readonly times: string | null;
  readonly mode: VenueMarginMode | null;
}

export interface UnsignedLeverage {
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

type SetLeverage = { readonly leverageBps: number; readonly marginMode: VenueMarginMode };

export function leverageDraftOf(market: VenueMarket, set: SetLeverage | null, read: boolean, draft: LeverageDraft) {
  const mode = draft.mode ?? (set && market.marginModes.includes(set.marginMode) ? set.marginMode : (market.marginModes[0] ?? 'isolated'));
  const times = draft.times ?? (set ? String(leverageTimes(set.leverageBps)) : '10');
  const typed = Number(times);
  const typedBps = Number.isInteger(typed) && typed >= 1 ? leverageBpsOf(typed) : null;
  const cap = market.maxLeverageBps;
  const withinCap = typedBps !== null && (cap === null || typedBps <= cap);
  const unsigned = set !== null && typedBps !== null && (typedBps !== set.leverageBps || mode !== set.marginMode);
  const touched = draft.times !== null || draft.mode !== null;
  const unsignedSetting: UnsignedLeverage | null =
    touched && withinCap && typedBps !== null && read && (set === null || unsigned) ? { leverageBps: typedBps, marginMode: mode } : null;
  return { mode, times, typedBps, cap, withinCap, unsigned, unsignedSetting };
}

function BroughtIntoView({ news, children }: { news: string; children: ReactNode }) {
  const reveal = useReveal<HTMLDivElement>(news, { onMount: true });
  return (
    <div ref={reveal} className="lt-stack-tight" data-testid="venue-leverage-answer">
      {children}
    </div>
  );
}

export function MarginStep({
  market,
  owner,
  run,
  disabled,
  held,
  draft,
  onDraft,
  round,
}: {
  market: VenueMarket;
  owner: string;
  run: RunAction;
  disabled: boolean;
  held: boolean;
  draft: LeverageDraft;
  onDraft: (draft: LeverageDraft) => void;
  round: number;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const current = useVenueRead((signal) => venue.leverage(owner, market.symbol, signal), `lev:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const set = current.data?.value ?? null;
  const { mode, times, typedBps, cap, withinCap, unsigned } = leverageDraftOf(market, set, current.data !== null, draft);
  const setMode = (next: VenueMarginMode) => onDraft({ ...draft, mode: next });
  const setTimes = (next: string) => onDraft({ ...draft, times: next });
  const [result, setResult] = useState<ActionResult | null>(null);
  const [refusal, setRefusal] = useState<{ text: string; round: number } | null>(null);
  const problem = refusal?.round === round ? refusal.text : null;
  const setProblem = (text: string | null) => setRefusal(text === null ? null : { text, round });
  const actionDraft = useRef(draftId());

  const review = useLeverageReview({ owner, symbol: market.symbol, mayHold: held, sign });
  const desktop = useAppProduct() === 'desktop';
  const refused = problem ?? review.problem;
  const news = refused ?? result?.kind ?? null;

  function press() {
    setProblem(null);
    setResult(null);
    if (typedBps === null) return setProblem(t('Leverage whole'));
    const bps = typedBps;
    if (cap !== null && bps > cap)
      return setProblem(
        t('Leverage above cap', { times: String(leverageTimes(bps)), cap: String(leverageTimes(cap)), symbol: deskName(market.symbol) }),
      );
    review.ask({ leverageBps: bps, marginMode: mode });
  }

  async function sign({ leverageBps, marginMode }: LeverageAsk) {
    const answer = await run(
      { kind: 'update_leverage', symbol: market.symbol, leverageBps, marginMode },
      { actionKey: keys.leverage(owner, market.symbol, marginMode, leverageBps, actionDraft.current) },
    ).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
    setResult(answer);
    if (!keepsDraft(answer)) actionDraft.current = draftId();
    current.reload();
  }

  const answer = (
    <>
      {refused ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {refused}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} onSession={press} />
    </>
  );

  return (
    <div className="lt-stack-tight" role="group" aria-label={t('Margin step')} data-testid="venue-margin" data-lit-part="leverage-step">
      <div role="radiogroup" aria-label={t('Margin mode')} className="lt-row">
        {MODES.map((m) => {
          const offered = market.marginModes.includes(m);
          return (
            <div key={m} data-mode={m} data-offered={offered ? 'true' : 'false'}>
              <Radio name={`mode-${market.symbol}`} value={m} checked={mode === m} disabled={!offered} onSelect={() => setMode(m)}>
                {t(`mode_${m}`)}
                {offered ? '' : ` · ${v('Not offered')}`}
              </Radio>
            </div>
          );
        })}
      </div>
      <p data-testid="venue-leverage-current">
        {set
          ? t('Leverage set', { times: String(leverageTimes(set.leverageBps)), mode: t(`mode_${set.marginMode}`) })
          : current.data
            ? t('Leverage not set')
            : ''}
      </p>
      <Field
        label={t('Leverage x')}
        id={leverageFieldId(market.symbol)}
        aria-label={t('Leverage x')}
        inputMode="numeric"
        value={times}
        onChange={(e) => setTimes(e.target.value)}
      />
      {unsigned && set && typedBps !== null ? (
        <p className="lt-hint" data-line="unsigned" data-testid="venue-leverage-unsigned">
          {t('Leverage typed not signed', {
            now: t('Leverage in force', { mode: t(`mode_${set.marginMode}`), times: String(leverageTimes(set.leverageBps)) }),
            typed: t('Leverage in force', { mode: t(`mode_${mode}`), times: String(leverageTimes(typedBps)) }),
          })}
        </p>
      ) : null}
      <p className="lt-hint" data-line="cap" data-testid="venue-leverage-cap">
        {cap === null
          ? t('Leverage cap none', { symbol: deskName(market.symbol) })
          : t('Leverage cap', { times: String(leverageTimes(cap)), symbol: deskName(market.symbol) })}
      </p>
      {withinCap && typedBps !== null ? (
        <MarginDifference owner={owner} market={market} leverageBps={typedBps} mode={mode} held={held} />
      ) : null}
      <Button tone="secondary" disabled={disabled || review.busy} onClick={press}>
        {t('Sign leverage')}
      </Button>
      {review.sheet}
      {desktop && news !== null ? <BroughtIntoView news={news}>{answer}</BroughtIntoView> : answer}
    </div>
  );
}

function MarginDifference({
  owner,
  market: { symbol, quoteAsset },
  leverageBps,
  mode,
  held,
}: {
  owner: string;
  market: Pick<VenueMarket, 'symbol' | 'quoteAsset'>;
  leverageBps: number;
  mode: VenueMarginMode;
  held: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead(
    (signal) => venue.leverageChange(owner, { symbol, leverageBps, marginMode: mode }, signal),
    held ? `levchg:${owner}:${symbol}:${mode}:${leverageBps}` : null,
    VENUE_POLL_MS,
  );
  if (read.failure)
    return held && read.failure.code === 'trade.venue.not_offered' ? (
      <p className="lt-hint" data-testid="venue-leverage-difference" data-line="no-difference">
        {t('Leverage no difference', { symbol: deskName(symbol) })}
      </p>
    ) : null;
  const change = read.data?.value;
  if (!change || /^0(\.0*)?$/.test(change.positionSize)) return null;
  const diff = change.difference;
  return (
    <div data-testid="venue-leverage-difference">
      <dl>
        <dt>{t('Leverage margin now')}</dt>
        <dd className="lt-num" data-line="margin-now">
          {amountAtStep(change.marginNow, quoteAsset)}
        </dd>
        <dt>{t('Leverage margin after', { times: String(leverageTimes(change.leverageBps)) })}</dt>
        <dd className="lt-num" data-line="margin-after">
          {amountAtStep(change.marginAfter, quoteAsset)}
        </dd>
      </dl>
      <p data-line="difference" data-difference={diff}>
        {/^0(\.0*)?$/.test(diff)
          ? t('Leverage margin same')
          : diff.startsWith('-')
            ? t('Leverage margin released', { amount: amountAtStep(diff.slice(1), quoteAsset) })
            : t('Leverage margin posted', { amount: amountAtStep(diff, quoteAsset) })}
      </p>
    </div>
  );
}
