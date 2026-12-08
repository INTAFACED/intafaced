/**
 * "Go to date" on the desk's chart (J-charts-desk-01 #5), as the Charts room has it: the person picks a date and time, the
 * chart reads older candles back from the venue until it holds that date, and centres the candle open at that moment,
 * keeping the zoom. A date before the venue's first candle, a date further back than one jump reads, a failed read and a
 * date in the future are each said in words; no candle is invented for a time the venue did not answer.
 */
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, DateInput } from '@intafaced/ui/lit';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { usePreferences } from '../../../shared/preferences';
import { useCentredBar } from '../../../shared/chart-stage';
import { barNumber, type ChartHost } from '../../charts/chart-host';
import { locateDate } from '../../charts/history';
import type { Candle } from '../../../data/types';
import { zoneName } from '../desk/time';
import { perpsChartCopy } from './chart-copy';
import type { Reach } from './older-candles';
import { RdMark } from './redesign/icons';

/** The date picked, as epoch ms, or null when the field is blank or not a date. A `datetime-local` value is the person's own clock time. */
export function pickedDate(raw: FormDataEntryValue | null): number | null {
  const target = typeof raw === 'string' && raw !== '' ? new Date(raw).getTime() : NaN;
  return Number.isFinite(target) ? target : null;
}

/** The candle a date lands on among `bars` (oldest first): the one open at that moment, or null when the date is before them all. */
export function candleAt(bars: readonly Candle[], target: number): Candle | null {
  const spot = locateDate(bars, target, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
  return spot.kind === 'show' ? (bars[spot.index + 1] ?? null) : null;
}

export function DeskGoToDate({
  host,
  venueName,
  reach,
  onClose,
}: {
  host: ChartHost | null;
  venueName: string;
  /** Reads older candles back until the date is on the chart (`useOlderCandles`). */
  reach: (target: number) => Promise<Reach>;
  onClose: () => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { timeZone, language } = usePreferences();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<{ index: number; nonce: number; bar: Candle } | null>(null);
  const chart = useRef<ChartHost['chart'] | null>(null);
  chart.current = host?.chart ?? null;
  useCentredBar(chart, focus, (index) => (focus && chart.current ? (barNumber(chart.current, focus.bar) ?? index) : index));

  const day = useMemo(() => {
    const format = dateTimeFormatter(
      {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        ...(zoneName(timeZone) ? { timeZone: zoneName(timeZone) } : {}),
      },
      language === 'en' ? 'en-GB' : language,
    );
    return (ms: number) => format.format(ms);
  }, [language, timeZone]);

  const go = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = pickedDate(new FormData(event.currentTarget).get('date'));
    if (target === null) return setNote(t('Date blank'));
    if (target > Date.now()) return setNote(t('Date in future'));
    setBusy(true);
    const reached = await reach(target).finally(() => setBusy(false));
    if (reached.kind === 'ended') return setNote(t('Date before start', { venue: venueName, earliest: day(reached.oldest) }));
    if (reached.kind === 'too-far') return setNote(t('Date too far', { oldest: day(reached.oldest) }));
    if (reached.kind === 'failed') return setNote(t('Date failed', { venue: venueName }));
    if (reached.kind === 'none') return setNote(t('Date no chart'));
    const bar = candleAt(reached.bars, target);
    if (bar === null) return setNote(t('Date before start', { venue: venueName, earliest: day(reached.bars[0]?.t ?? target) }));
    setNote(null);
    setFocus({ index: reached.bars.indexOf(bar), nonce: Date.now(), bar });
  };

  return (
    <div className="pdc-date" data-testid="perps-chart-date" data-centred={focus ? String(focus.bar.t) : undefined}>
      <form className="pdc-date-form" aria-label={t('Go to date')} onSubmit={(event) => void go(event)}>
        <label className="pdc-date-field">
          <span>{t('Go to date')}</span>
          <DateInput type="datetime-local" name="date" required />
        </label>
        <Button tone="quiet" size="sm" type="submit" disabled={busy}>
          {t('Go')}
        </Button>
        <Button tone="bare" type="button" aria-label={t('Date close')} title={t('Date close')} onClick={onClose}>
          <RdMark name="remove" size={12} />
        </Button>
      </form>
      {busy ? (
        <p className="lt-note" role="status">
          {t('Older reading')}
        </p>
      ) : note ? (
        <p className="lt-note" role="status" data-testid="perps-chart-date-note">
          {note}
        </p>
      ) : null}
    </div>
  );
}
