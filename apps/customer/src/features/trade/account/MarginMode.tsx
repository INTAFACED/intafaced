import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import type { AsOf, VenueAccountSummary } from '../venue-api';
import { crossSwitchRefusal } from './margin-mode';
import { marginModeCopy } from './margin-mode-copy';

/**
 * The venue account's margin mode (J-derivatives-25 #5): the mode as the venue reports it, and Switch margin mode, whose
 * pick of Cross is prechecked against the venue's own report before anything is signed. While the venue publishes no
 * cross maintenance tiers the switch is refused naming the venue, and the account stays as it is. Nothing here moves
 * money, and the ledger posts nothing.
 */

type T = ReturnType<typeof marginModeCopy.useCopy>['t'];
type Pick = 'isolated' | 'cross';

const modeWord = (t: T, mode: VenueAccountSummary['marginMode']) => (mode === 'cross' ? t('cross') : t('isolated'));

export function MarginModePanel({ summary, venue }: { summary: AsOf<VenueAccountSummary> | null; venue: { name: string } }) {
  const { t } = marginModeCopy.useCopy();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Pick | null>(null);
  if (!summary) return null;
  const s = summary.value;
  const mode = s.marginMode;
  const word = modeWord(t, mode);
  const refusal = picked === 'cross' ? crossSwitchRefusal(s) : null;
  return (
    <section className="lt-stack" data-testid="margin-mode" aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <p className="lt-hint">
        {t('source', { venue: venue.name })} · <span data-as-of={summary.asOf}>{new Date(summary.asOf).toLocaleTimeString()}</span>
      </p>
      <p data-testid="margin-mode-line" data-value={mode ?? 'unknown'}>
        {mode === undefined ? t('modeUnknown') : t('modeLine', { mode: word })}
      </p>
      {open ? (
        <div className="lt-stack" data-testid="margin-mode-switch">
          <p className="lt-hint">{t('pickLine', { venue: venue.name })}</p>
          <div className="lt-actions">
            <Button data-testid="margin-mode-pick-isolated" onClick={() => setPicked('isolated')}>
              {t('isolated')}
            </Button>
            <Button data-testid="margin-mode-pick-cross" onClick={() => setPicked('cross')}>
              {t('cross')}
            </Button>
            <Button
              onClick={() => {
                setOpen(false);
                setPicked(null);
              }}
            >
              {t('close')}
            </Button>
          </div>
          {picked === 'isolated' ? <p data-testid="margin-mode-answer">{t('alreadyIsolated', { venue: venue.name })}</p> : null}
          {picked === 'cross' ? <CrossAnswer t={t} s={s} refusal={refusal} venue={venue.name} word={word} /> : null}
        </div>
      ) : (
        <Button data-testid="margin-mode-open" onClick={() => setOpen(true)}>
          {t('open')}
        </Button>
      )}
    </section>
  );
}

function CrossAnswer({
  t,
  s,
  refusal,
  venue,
  word,
}: {
  t: T;
  s: VenueAccountSummary;
  refusal: ReturnType<typeof crossSwitchRefusal>;
  venue: string;
  word: string;
}) {
  if (refusal === 'tiers_unpublished' || refusal === 'mode_unknown')
    return (
      <p role="alert" className="lt-refusal" data-testid="margin-mode-refused" data-code={refusal}>
        {refusal === 'tiers_unpublished' ? t('tiersUnpublished', { venue, mode: word }) : t('modeNotKnown', { venue })}
      </p>
    );
  if (refusal === 'already') return <p data-testid="margin-mode-answer">{t('already', { venue })}</p>;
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
      <p className="lt-hint" data-testid="margin-mode-not-built">
        {t('notBuilt', { mode: word })}
      </p>
    </div>
  );
}
