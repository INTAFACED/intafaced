import { moneyCopy } from '../copy';
import { navigate, num } from '../deps';
import type { PnlFigure, PnlViewName } from '../pnl-model';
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
  'Figure cost unknown' | 'Figure no price' | 'Figure no trades' | 'Figure no open lots'
> = {
  cost_unknown: 'Figure cost unknown',
  no_price: 'Figure no price',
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

export function showView(search: string, next: PnlViewName) {
  const params = new URLSearchParams(search);
  if (next === 'all') params.delete('view');
  else params.set('view', next);
  const query = params.toString();
  navigate(`/money/pnl${query === '' ? '' : `?${query}`}`, true);
}
