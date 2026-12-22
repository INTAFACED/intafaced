import { moneyCopy } from '../copy';
import { navigate, num } from '../deps';
import type { PnlFigure, PnlMissing, PnlViewName } from '../pnl-model';
import { Amount } from './parts';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

export const VIEW_COPY: Record<PnlViewName, 'View all' | 'View realised' | 'View unrealised' | 'View last' | 'View day'> = {
  all: 'View all',
  realised: 'View realised',
  unrealised: 'View unrealised',
  last: 'View last',
  day: 'View day',
};

export const VIEW_RULE: Record<
  PnlViewName,
  'View all rule' | 'View realised rule' | 'View unrealised rule' | 'View last rule' | 'View day rule'
> = {
  all: 'View all rule',
  realised: 'View realised rule',
  unrealised: 'View unrealised rule',
  last: 'View last rule',
  day: 'View day rule',
};

const FIGURE_COPY: Record<
  Exclude<PnlFigure, { kind: 'value' }>['reason'],
  | 'Figure cost unknown'
  | 'Figure no price'
  | 'Figure spot unread'
  | 'Figure perps unread'
  | 'Figure perps reading'
  | 'Figure perps left out'
  | 'Figure no trades'
  | 'Figure no open lots'
> = {
  cost_unknown: 'Figure cost unknown',
  no_price: 'Figure no price',
  spot_unread: 'Figure spot unread',
  perps_unread: 'Figure perps unread',
  perps_reading: 'Figure perps reading',
  perps_left_out: 'Figure perps left out',
  no_trades: 'Figure no trades',
  no_open_lots: 'Figure no open lots',
};

export function FigureText({ figure, hidden, copy }: { figure: PnlFigure; hidden: boolean; copy: Copy }) {
  return figure.kind === 'value' ? (
    <Amount value={num.moneyChange(figure.usd)} hidden={hidden} />
  ) : (
    <span data-reason={figure.reason}>{copy.t(FIGURE_COPY[figure.reason])}</span>
  );
}

const LEFT_COPY: Record<
  Extract<PnlMissing, { part: string }>['part'],
  'Left spot' | 'Left sales' | 'Left perps' | 'Left fees' | 'Left funding'
> = { spot: 'Left spot', sales: 'Left sales', perps: 'Left perps', fees: 'Left fees', funding: 'Left funding' };

export function LeftOut({ figure, copy }: { figure: PnlFigure; copy: Copy }) {
  const { t } = copy;
  if (figure.kind !== 'unknown') return null;
  const what = figure.missing.map((m) => ('coin' in m ? t('Left coin', { asset: m.coin }) : t(LEFT_COPY[m.part]))).join(', ');
  return (
    <p data-testid="money-note" className="app-pline" data-label="left-out">
      {t('Left out', { what })}
    </p>
  );
}

export function showView(search: string, next: PnlViewName) {
  const params = new URLSearchParams(search);
  if (next === 'all') params.delete('view');
  else params.set('view', next);
  const query = params.toString();
  navigate(`/money/pnl${query === '' ? '' : `?${query}`}`, true);
}
