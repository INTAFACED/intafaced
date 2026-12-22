import { localeNumber } from '@intafaced/i18n/display';
import { fmtPct, fmtPrice, UNKNOWN } from '../../../../data';
import { dec, roundScaled, toFixedString } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { dayHeading, monthHeading, utcDay } from '../../../../shared/time';
import { useBalance, useDeskView } from '../futures/desk-view';
import { onDesk, signedText } from '../futures/signed';
import { VENUE_FILLS_KEPT, type DayResult } from './day-results';
import { closedOn, howTraded, type ClosedByDay, type HowTraded as Figures } from './how-traded';
import { tradedCopy } from './traded-copy';
import './traded.css';

const DAY_MS = 86_400_000;

export const resultSign = (value: string) => (value.startsWith('-') ? 'down' : /[1-9]/.test(value) ? 'up' : 'flat');
export const withSign = (value: string) => onDesk(signedText(value), value.startsWith('-') ? value : `+${value}`);
export function resultText(result: string): string {
  const cents = toFixedString(roundScaled(dec(result) ?? 0n, 2), 2);
  return withSign(displayAmount(/[1-9]/.test(cents) || !/[1-9]/.test(result) ? cents : result));
}

function rateText({ won, counted, winRate }: Figures): string {
  const at = (ratio: string, places: number) => fmtPct(ratio, { places, signed: false });
  const honest = (places: number) =>
    (won === 0 || at(winRate, places) !== at('0', places)) && (won === counted || at(winRate, places) !== at('1', places));
  return at(winRate, [0, 1].find(honest) ?? 2);
}

export function HowTraded({
  month,
  asset,
  result,
  days,
  closed,
}: {
  month: string;
  asset: string;
  result: string | null;
  days: readonly DayResult[];
  closed: ClosedByDay | null;
}) {
  const { t } = tradedCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const { traded, leftOut } = howTraded(closed ? days.flatMap(({ day }) => closedOn(closed, day) ?? []) : []);
  const from = closed?.lastPartDay && closed.lastPartDay >= `${month}-01` ? utcDay(Date.parse(closed.lastPartDay) + DAY_MS) : null;
  const money = (value: string | null | undefined) =>
    value === null || value === undefined ? (
      UNKNOWN
    ) : (
      <span className="lt-signed" data-direction={hideBalances ? 'flat' : resultSign(value)}>
        {shown(resultText(value))} <small>{asset}</small>
      </span>
    );
  const factor = traded && (traded.profitFactor === null ? t('No losers') : fmtPrice(traded.profitFactor, '0.01'));
  const figures = [
    { key: 'result', label: t('After fees'), figure: money(result) },
    {
      key: 'win-rate',
      label: t('Win rate'),
      figure: traded ? t('Win rate of', { rate: rateText(traded), count: localeNumber(traded.counted) }) : UNKNOWN,
    },
    { key: 'average', label: t('Average'), figure: money(traded?.average) },
    { key: 'factor', label: t('Profit factor'), figure: factor === null ? UNKNOWN : shown(factor) },
  ];
  return (
    <div className="pdl-traded" role="group" aria-label={t('Figures name', { month: monthHeading(month) })} data-testid="perps-traded">
      <dl>
        {figures.map(({ key, label, figure }) => (
          <div key={key} data-figure={key}>
            <dt>{label}</dt>
            <dd className="lt-num">{figure}</dd>
          </div>
        ))}
      </dl>
      {from ? <p className="pdl-note">{t('Counts from', { limit: localeNumber(VENUE_FILLS_KEPT), date: dayHeading(from) })}</p> : null}
      {leftOut > 0 ? (
        <p className="pdl-note" data-testid="perps-traded-left-out">
          {t(traded ? 'Left out' : 'None known', { count: leftOut })}
        </p>
      ) : null}
    </div>
  );
}

export function HowTradedCounted() {
  const { t } = tradedCopy.useCopy();
  return (['How result', 'How win rate', 'How average', 'How factor', 'How day'] as const).map((line) => (
    <span key={line} className="pdl-how-line">
      {t(line)}
    </span>
  ));
}
