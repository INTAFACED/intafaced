import type { LotBookLot, LotMethod, LotMethodSource, PnlFigure, PnlViewName, UnknownReason } from '../pnl-model';

export const REASON_COPY: Record<UnknownReason, 'Cost unknown' | 'No price now' | 'Cost not reconciled' | 'Not counted'> = {
  cost_unknown: 'Cost unknown',
  no_price: 'No price now',
  not_reconciled: 'Cost not reconciled',
  not_counted: 'Not counted',
};

export const METHOD_COPY: Record<LotMethod, 'Method FIFO' | 'Method LIFO' | 'Method HIFO' | 'Method AVERAGE'> = {
  FIFO: 'Method FIFO',
  LIFO: 'Method LIFO',
  HIFO: 'Method HIFO',
  AVERAGE: 'Method AVERAGE',
};

export const METHOD_WORD: Record<LotMethod, 'Method word FIFO' | 'Method word LIFO' | 'Method word HIFO' | 'Method word AVERAGE'> = {
  FIFO: 'Method word FIFO',
  LIFO: 'Method word LIFO',
  HIFO: 'Method word HIFO',
  AVERAGE: 'Method word AVERAGE',
};

export const METHOD_SUB: Record<LotMethod, 'Method sub FIFO' | 'Method sub LIFO' | 'Method sub HIFO' | 'Method sub AVERAGE'> = {
  FIFO: 'Method sub FIFO',
  LIFO: 'Method sub LIFO',
  HIFO: 'Method sub HIFO',
  AVERAGE: 'Method sub AVERAGE',
};

export const SOURCE_COPY: Record<
  LotBookLot['source'],
  'Source trade' | 'Source deposit' | 'Source reward' | 'Source transfer_in' | 'Source other_in'
> = {
  trade: 'Source trade',
  deposit: 'Source deposit',
  reward: 'Source reward',
  transfer_in: 'Source transfer_in',
  other_in: 'Source other_in',
};

export const METHOD_SOURCE_COPY: Record<
  LotMethodSource,
  'Method from preview' | 'Method from day' | 'Method from coin' | 'Method from account' | 'Method from default'
> = {
  preview: 'Method from preview',
  day: 'Method from day',
  asset: 'Method from coin',
  account: 'Method from account',
  default: 'Method from default',
};

export const RESIDUAL_COPY: Record<
  string,
  | 'Residual underflow'
  | 'Residual cost unavailable'
  | 'Residual unreconciled'
  | 'Residual incomplete'
  | 'Residual deposit policy'
  | 'Residual price at time'
> = {
  'tax.lot_underflow': 'Residual underflow',
  'tax.cost_basis_unavailable': 'Residual cost unavailable',
  'tax.lot_book_unreconciled': 'Residual unreconciled',
  'tax.lot_book_incomplete': 'Residual incomplete',
  'tax.deposit_basis_policy_unset': 'Residual deposit policy',
  'tax.price_at_time_unavailable': 'Residual price at time',
};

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

export const FIGURE_COPY: Record<
  Exclude<PnlFigure, { kind: 'value' }>['reason'],
  'Figure cost unknown' | 'Figure no price' | 'Figure no trades' | 'Figure no open lots'
> = {
  cost_unknown: 'Figure cost unknown',
  no_price: 'Figure no price',
  no_trades: 'Figure no trades',
  no_open_lots: 'Figure no open lots',
};
