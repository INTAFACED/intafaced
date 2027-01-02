import type { Part } from '../parts';
import * as views from './Views';
import { chartPart } from '../chart';
import { KINDS } from '../boxes/kinds';

const panel = (kind: keyof typeof views): Part => ({ kind, ...KINDS[kind], first: {}, view: views[kind] });

export const parts: Part[] = [
  chartPart,
  panel('book'),
  panel('trades'),
  panel('ticket'),
  panel('watchlist'),
  panel('account'),
  panel('positions'),
  panel('orders'),
  panel('history'),
  panel('funding'),
  panel('exposure'),
  panel('scanner'),
  panel('depth'),
  panel('flow'),
  panel('blocks'),
  panel('profile'),
  panel('pulse'),
  panel('turnover'),
  panel('relative'),
  panel('alerts'),
];
export default parts;
