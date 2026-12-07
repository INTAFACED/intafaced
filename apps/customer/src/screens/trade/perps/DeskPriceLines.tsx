/**
 * Price lines on the desk's chart (J-charts-desk-03 #8): a labelled line at one exact price the person types, checked against the market's tick size, drawn on the chart's own canvas. The lines are the
 * Charts room's own, kept on this device per market under the same key, so a line added in either place shows in both.
 * A refused price names its reason and draws nothing; a removed line leaves the chart at once.
 */
import { useState, type FormEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { useSession } from '../../../features/session/session';
import { useDeviceSetting } from '../../../features/trade/hooks';
import { chartValue } from '../../../shared/chart-value';
import { useChartPriceLines } from '../../../shared/chart-overlay';
import type { ChartHost } from '../../charts/chart-host';
import { chartsCopy } from '../../charts/copy';
import {
  checkPriceLine,
  isPriceLineStore,
  linesFor,
  PRICE_LABEL_LIMIT,
  priceLinesKey,
  type PriceLine,
  type PriceLineStore,
} from '../../charts/price-lines';
import { RdMark } from './redesign/icons';

/** The person's price lines on `symbol`, and the way to change them. */
export function useDeskPriceLines(symbol: string): { lines: PriceLine[]; change: (next: PriceLine[]) => void } {
  const { userId } = useSession();
  const [store, setStore] = useDeviceSetting<PriceLineStore>(priceLinesKey(userId), {}, isPriceLineStore);
  return {
    lines: linesFor(store, symbol),
    change: (next) => setStore((now) => ({ ...now, [symbol]: next })),
  };
}

/** Draws the lines on the chart, the Charts room's way (dashed, quiet, titled with the label), and lists them for a screen reader. */
export function DeskPriceLinesDrawn({ host, lines }: { host: ChartHost | null; lines: readonly PriceLine[] }) {
  const { t } = chartsCopy.useCopy();
  useChartPriceLines(
    host,
    lines.map((line) => ({ price: chartValue(line.price), token: '--lit-text-2', lineWidth: 1, lineStyle: 2, title: line.label })),
    lines.map((line) => `${line.price}|${line.label}`).join(','),
    // What the library holds for each line just drawn, read back from the line itself ("<price>|<title>", one per row),
    // so a check on it is a check on the drawing.
    (drawn) =>
      host?.element.setAttribute(
        'data-drawn-price-lines',
        drawn
          .map((line) => (line as { options?: () => { price?: number; title?: string } }).options?.())
          .map((options) => (options ? `${options.price ?? ''}|${options.title ?? ''}` : ''))
          .join('\n'),
      ),
  );
  if (lines.length === 0) return null;
  return (
    <ul className="sr-only" aria-label={t('Price lines')} data-testid="perps-price-lines">
      {lines.map((line) => (
        <li key={line.id} data-price={line.price}>
          {t('Price line item', { label: line.label, price: line.price })}
        </li>
      ))}
    </ul>
  );
}

/** The drawing menu's Price line row: it opens the form that adds a line, then the lines on this market, each removable. */
export function DeskPriceLineRows({
  lines,
  tickSize,
  onChange,
}: {
  lines: readonly PriceLine[];
  tickSize: string;
  onChange: (next: PriceLine[]) => void;
}) {
  const { t } = chartsCopy.useCopy();
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const checked = checkPriceLine(String(form.get('price') ?? ''), tickSize);
    if (!checked.ok) {
      setRefusal(
        checked.reason === 'blank'
          ? t('Price line blank')
          : checked.reason === 'tick-unset'
            ? t('Price line tick unset')
            : checked.reason === 'off-tick'
              ? t('Price line off tick', { tick: tickSize })
              : t('Price line not positive'),
      );
      return;
    }
    const label = String(form.get('label') ?? '')
      .trim()
      .slice(0, PRICE_LABEL_LIMIT);
    onChange([...lines, { id: `${Date.now()}-${lines.length}`, price: checked.price, label: label || checked.price }]);
    setRefusal(null);
    event.currentTarget.reset();
  };

  return (
    <div className="pdc-price-lines" data-testid="perps-price-line-tools">
      <Button tone="bare" className="lo-draw-row" data-draw="Price line" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
        <RdMark name="lines" />
        <span className="lo-draw-label">{t('Price line')}</span>
      </Button>
      {open ? (
        <form className="pdc-fly-more" onSubmit={add} aria-label={t('Price line title')}>
          <Field label={t('Price line price')} name="price" type="text" inputMode="decimal" autoComplete="off" />
          <Field label={t('Price line label')} name="label" type="text" maxLength={PRICE_LABEL_LIMIT} autoComplete="off" />
          <Button tone="quiet" size="sm" type="submit">
            {t('Price line add')}
          </Button>
        </form>
      ) : null}
      {refusal ? (
        <p className="lt-note pdc-fly-more" role="status" data-code="trade.chart.price_line_refused">
          {refusal}
        </p>
      ) : null}
      {open || lines.length > 0 ? (
        lines.length === 0 ? (
          <p className="lt-note pdc-fly-more">{t('Price line none')}</p>
        ) : (
          <ul className="pdc-fly-more" aria-label={t('Price lines')}>
            {lines.map((line) => (
              <li key={line.id} data-price={line.price} className="lo-draw-row">
                <span className="lo-draw-label">{t('Price line item', { label: line.label, price: line.price })}</span>
                <Button
                  tone="bare"
                  aria-label={t('Price line remove', { price: line.price })}
                  title={t('Price line remove', { price: line.price })}
                  onClick={() => onChange(lines.filter((row) => row.id !== line.id))}
                >
                  <RdMark name="remove" size={12} />
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
