import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { draftId, keys, type AsOf, type VenueAccountSummary } from '../venue-api';
import { useVenueActions, useVenueApi, type ActionResult } from '../venue/VenueKit';
import { CROSS_READ_DEADLINE_MS, crossSwitchRefusal, readCrossPlan, type CrossPlan, type CrossTarget } from './margin-mode';
import { marginModeCopy } from './margin-mode-copy';
import { localeTime } from '@intafaced/i18n/display';
import { percentOf } from '../positions/positions-math';

/**
 * The venue account's margin mode (J-derivatives-25 #5 #6): the mode as the venue reports it, and Switch margin mode, whose
 * pick of Cross is prechecked against the venue's own report before anything is signed. While the venue publishes no
 * cross maintenance tiers the switch is refused naming the venue, and the account stays as it is (#5). With its tiers
 * published, the precheck lists nothing blocking and names each market the switch sets; the person's wallet then signs
 * one `update_leverage` to cross per market, each sent once under its own key, and the account reads Cross with its
 * equity, maintenance requirement, margin ratio and free margin exactly as the venue reports them, with their time (#6).
 * Nothing here moves money, and the ledger posts nothing.
 */

type T = ReturnType<typeof marginModeCopy.useCopy>['t'];
type Pick = 'isolated' | 'cross';
type Venue = { id: string | undefined; name: string };
type Plan = { at: 'reading' } | Exclude<CrossPlan, { at: 'stopped' }>;
type Signed = { at: 'signing' } | { at: 'done'; results: { symbol: string; result: ActionResult }[] };

const modeWord = (t: T, mode: VenueAccountSummary['marginMode']) => (mode === 'cross' ? t('cross') : t('isolated'));
const times = (bps: number) => String(bps / 10_000);
const acceptedOf = (r: ActionResult) => r.kind === 'outcome' && r.outcome.accepted;

export function MarginModePanel({
  owner,
  summary,
  venue,
  onChanged,
}: {
  owner: string;
  summary: AsOf<VenueAccountSummary> | null;
  venue: Venue;
  onChanged: () => void;
}) {
  const { t } = marginModeCopy.useCopy();
  const api = useVenueApi();
  const { run } = useVenueActions(owner);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [signed, setSigned] = useState<Signed | null>(null);
  // One draft per market and leverage on this page: a second press of the same switch is the same signed action.
  const drafts = useRef(new Map<string, string>());
  // The precheck's reads now open: a new pick or Cancel stops them, so a stale answer never lands.
  const reading = useRef<AbortController | null>(null);
  const stopReading = () => {
    reading.current?.abort();
    reading.current = null;
  };
  if (!summary) return null;
  const s = summary.value;
  const mode = s.marginMode;
  const word = modeWord(t, mode);
  const refusal = picked === 'cross' ? crossSwitchRefusal(s) : null;

  // What the switch would set, read from the venue now: its markets and the person's own setting on each.
  const pickCross = async () => {
    setPicked('cross');
    setSigned(null);
    if (crossSwitchRefusal(s) !== null) {
      stopReading();
      return setPlan(null);
    }
    setPlan({ at: 'reading' });
    stopReading();
    const mine = new AbortController();
    reading.current = mine;
    const next = await readCrossPlan(api, {
      owner,
      venueId: venue.id,
      deadlineMs: CROSS_READ_DEADLINE_MS,
      timedOut: t('readTimedOut', { seconds: String(CROSS_READ_DEADLINE_MS / 1000) }),
      signal: mine.signal,
    });
    if (next.at === 'stopped' || reading.current !== mine) return;
    reading.current = null;
    setPlan(next);
  };

  const sign = async (targets: CrossTarget[]) => {
    setSigned({ at: 'signing' });
    const results: { symbol: string; result: ActionResult }[] = [];
    for (const target of targets) {
      const at = `${target.symbol}:${target.leverageBps}`;
      const draft = drafts.current.get(at) ?? draftId();
      drafts.current.set(at, draft);
      const result = await run(
        { kind: 'update_leverage', symbol: target.symbol, leverageBps: target.leverageBps, marginMode: 'cross' },
        { actionKey: keys.leverage(owner, target.symbol, 'cross', target.leverageBps, draft), ...(venue.id ? { venueId: venue.id } : {}) },
      );
      results.push({ symbol: target.symbol, result });
      if (!acceptedOf(result)) break;
    }
    setSigned({ at: 'done', results });
    onChanged();
  };

  return (
    <section className="lt-stack" data-testid="margin-mode" aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <p className="lt-hint">
        {t('source', { venue: venue.name })} · <span data-as-of={summary.asOf}>{localeTime(new Date(summary.asOf))}</span>
      </p>
      <p data-testid="margin-mode-line" data-value={mode ?? 'unknown'}>
        {mode === undefined ? t('modeUnknown') : t('modeLine', { mode: word })}
      </p>
      {mode === 'cross' ? <CrossFigures t={t} summary={summary} /> : null}
      {signed?.at === 'done' ? <SignedLine t={t} results={signed.results} venue={venue.name} /> : null}
      {open ? (
        <div className="lt-stack" data-testid="margin-mode-switch">
          <p className="lt-hint">{t('pickLine', { venue: venue.name })}</p>
          <div className="lt-actions">
            <Button
              data-testid="margin-mode-pick-isolated"
              onClick={() => {
                stopReading();
                setPicked('isolated');
                setPlan(null);
              }}
            >
              {t('isolated')}
            </Button>
            <Button data-testid="margin-mode-pick-cross" onClick={() => void pickCross()}>
              {t('cross')}
            </Button>
            <Button
              onClick={() => {
                stopReading();
                setOpen(false);
                setPicked(null);
                setPlan(null);
              }}
            >
              {t('close')}
            </Button>
          </div>
          {picked === 'isolated' ? <p data-testid="margin-mode-answer">{t('alreadyIsolated', { venue: venue.name })}</p> : null}
          {picked === 'cross' ? (
            <CrossAnswer
              t={t}
              s={s}
              refusal={refusal}
              venue={venue.name}
              word={word}
              plan={plan}
              signing={signed?.at === 'signing'}
              onSign={(targets) => void sign(targets)}
            />
          ) : null}
        </div>
      ) : (
        <Button data-testid="margin-mode-open" onClick={() => setOpen(true)}>
          {t('open')}
        </Button>
      )}
    </section>
  );
}

/**
 * The account's figures in cross, each an exact decimal as the venue reports it, with the venue's time (#6). The margin
 * ratio, which the venue reports as a fraction, reads as its exact percent, as the cross panel and /trade/positions show
 * it; its `data-value` keeps the venue's own figure.
 */
function CrossFigures({ t, summary }: { t: T; summary: AsOf<VenueAccountSummary> }) {
  const s = summary.value;
  const ratio = s.marginRatio.known ? s.marginRatio.value : null;
  return (
    <dl className="lt-kv" data-testid="margin-mode-figures">
      <Line name="equity" label={t('equity')} value={s.equity} shown={`${s.equity} ${s.asset}`} />
      <Line name="maintenance" label={t('maintenance')} value={s.maintenanceMargin} shown={`${s.maintenanceMargin} ${s.asset}`} />
      <Line name="ratio" label={t('ratio')} value={ratio ?? ''} shown={ratio === null ? t('notReported') : `${percentOf(ratio)}%`} />
      <Line name="free" label={t('free')} value={s.free} shown={`${s.free} ${s.asset}`} />
      <div data-line="as-of">
        <dt>{t('asOfLabel')}</dt>
        <dd data-as-of={summary.asOf}>{localeTime(new Date(summary.asOf))}</dd>
      </div>
    </dl>
  );
}

function Line({ name, label, value, shown }: { name: string; label: string; value: string; shown: string }) {
  return (
    <div data-line={name} data-value={value}>
      <dt>{label}</dt>
      <dd className="lt-mono">{shown}</dd>
    </div>
  );
}

/** What the signed switch came to, market by market, in this panel's words. */
function SignedLine({ t, results, venue }: { t: T; results: { symbol: string; result: ActionResult }[]; venue: string }) {
  const all = results.every((r) => acceptedOf(r.result));
  const failed = results.find((r) => !acceptedOf(r.result));
  const detail = (r: ActionResult) =>
    r.kind === 'outcome' && !r.outcome.accepted
      ? r.outcome.refusal.detail
      : r.kind === 'refused'
        ? r.message
        : r.kind === 'wallet_failed'
          ? r.message
          : r.kind === 'rejected'
            ? t('walletRejected')
            : t('pending', { venue });
  return (
    <p
      role={all ? 'status' : 'alert'}
      className={all ? undefined : 'lt-refusal'}
      data-testid="margin-mode-result"
      data-accepted={all ? 'true' : 'false'}
    >
      {all
        ? t('switched', { venue, markets: results.map((r) => r.symbol).join(', ') })
        : t('switchRefused', { venue, symbol: failed?.symbol ?? '', detail: failed ? detail(failed.result) : '' })}
    </p>
  );
}

function CrossAnswer({
  t,
  s,
  refusal,
  venue,
  word,
  plan,
  signing,
  onSign,
}: {
  t: T;
  s: VenueAccountSummary;
  refusal: ReturnType<typeof crossSwitchRefusal>;
  venue: string;
  word: string;
  plan: Plan | null;
  signing: boolean;
  onSign: (targets: CrossTarget[]) => void;
}) {
  if (refusal === 'tiers_unpublished' || refusal === 'mode_unknown')
    return (
      <p role="alert" className="lt-refusal" data-testid="margin-mode-refused" data-code={refusal}>
        {refusal === 'tiers_unpublished' ? t('tiersUnpublished', { venue, mode: word }) : t('modeNotKnown', { venue })}
      </p>
    );
  if (refusal === 'already') return <p data-testid="margin-mode-answer">{t('already', { venue })}</p>;
  if (plan?.at === 'failed')
    return (
      <p role="alert" className="lt-refusal" data-testid="margin-mode-refused" data-code="read_failed">
        {t('readFailed', { venue, detail: plan.detail, mode: word })}
      </p>
    );
  if (plan?.at === 'ready' && plan.targets.length === 0)
    return (
      <p role="alert" className="lt-refusal" data-testid="margin-mode-refused" data-code="no_cross_market">
        {t('noCrossMarket', { venue, mode: word })}
      </p>
    );
  const tiers = s.crossTiers?.known ? s.crossTiers.value : [];
  return (
    <div data-testid="margin-mode-precheck">
      <p>{t('nothingBlocking', { venue })}</p>
      <ul>
        {tiers.map((tier) => (
          <li key={tier.fromNotional} data-from={tier.fromNotional} data-rate={tier.maintenanceRate}>
            {t('tierLine', { from: tier.fromNotional, rate: tier.maintenanceRate, leverage: String(tier.maxLeverageBps / 10_000) })}
          </li>
        ))}
      </ul>
      {plan?.at === 'ready' ? (
        <>
          <p>{t('setsLine', { venue })}</p>
          <ul data-testid="margin-mode-targets">
            {plan.targets.map((target) => (
              <li key={target.symbol} data-symbol={target.symbol} data-leverage-bps={target.leverageBps}>
                {t('targetLine', { symbol: target.symbol, leverage: times(target.leverageBps) })}
              </li>
            ))}
          </ul>
          <Button tone="primary" data-testid="margin-mode-sign" disabled={signing} onClick={() => onSign(plan.targets)}>
            {t('sign')}
          </Button>
        </>
      ) : (
        <p className="lt-hint">{t('reading', { venue })}</p>
      )}
    </div>
  );
}
