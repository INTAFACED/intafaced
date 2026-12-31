/**
 * What is written on the desk before anything is known: its bar, the names of its boxes, its foot. Each word stands in the element that the desk itself
 * writes it in, so that the desk's own sheet puts both on the same pixels; `words.test.tsx` holds them together. No figure is among them.
 */
import { type Desk, type Desks, desksOn, type SetUp, pinned, TOLD } from '../ui/desk/boxes/desks';
import { guestTitle } from '../ui/desk/parts/guest-title';
import { type Kind, KINDS, marks, sends } from '../ui/desk/boxes/kinds';
import type { Group, Rect } from '../ui/desk/boxes/layout';
import { paths } from '../ui/desk/look/icons';
import mark from '../ui/desk/mark.svg';
import type { Frame, Who } from './frame';
import { h, icon } from './h';

/** The times above a chart until a person sets out their own: `FAVOURITES` in `ui/desk/chart/steps.ts`. */
export const TIMES: readonly string[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
export interface Known {
  desks: Desks;
  desk: Desk;
  who: Who;
  /** The market in front. */
  market: string;
  /** Which times a person set out above their charts. */
  times: readonly string[];
  search: Frame['search'];
}

const tool = (...kids: readonly (Node | string)[]): HTMLElement => h('button', 'tool', ...kids);
const grow = (): HTMLElement => h('i', 'grow');
/** The way in to a box takes its room and isn't seen. */
const more = (): HTMLElement => h('button', 'tool boxMore');

/** Up to here a name is ours. One that a person gave is theirs, and is written only once the answer said that it is them. */
const nameOf = (desk: SetUp, who: Who): string => (who !== undefined ? desk.name : desk.made ? TOLD[desk.made].name : '');

export function bar({ desks, who, search }: Known, film: string | null, ultra = false): HTMLElement {
  const on = desksOn(desks).id,
    shown = pinned(desks, film, ultra);
  return h(
    'header',
    'topbar',
    h('button', 'brand named', h('img', { src: mark, alt: '' }), 'Home'),
    h(
      'nav',
      '',
      ...shown.map((one) =>
        h(
          'button',
          one.id === on ? 'active' : '',
          icon(paths[one.made === 'focus' ? 'candles' : 'desk'], 13),
          h('span', 'deskName', nameOf(one, who)),
        ),
      ),
      tool(icon(paths.down, 13)),
      tool(icon('M3 4h18v16H3zM12 4v16M3 12h18', 14)),
      tool(icon(paths.plus, 14)),
      h('button', '', icon(paths.markets, 13), 'Markets'),
    ),
    h('button', 'search', icon(paths.search, 13), h('span', '', 'Search'), h('kbd', '', search[0]), h('kbd', '', 'K')),
    who === undefined
      ? h('div', 'status')
      : h(
          'div',
          'status',
          h('button', '', icon(paths.money, 13), h('span', 'accountName', 'Trading account'), icon(paths.down, 12)),
          tool(icon(paths.settings, 15)),
          who === null ? h('button', '', 'Sign in') : h('button', 'avatar tip'),
        ),
  );
}

export const foot = ({ search }: Known): HTMLElement =>
  h(
    'footer',
    'foot waking',
    h('span', '', h('i', 'dot'), h('span', 'sayAll', 'Opening the desk…'), h('span', 'sayShort', 'Opening the desk…')),
    grow(),
    h('button', '', '↑ ↓ Markets'),
    h('button', '', search[1], ' Search'),
    h('button', '', '?'),
    h('button', '', 'What can hurt me?'),
  );

/** "1d" is written 1D, "1m" stays: `label` in the chart. */
const time = (step: string): string => (/[dw]$/.test(step) ? step.toUpperCase() : step);
function times(all: readonly string[], step: string, w: number): HTMLElement {
  const row = w < 560 ? [step] : all.includes(step) ? all : [...all, step];
  return h(
    'div',
    'intervals',
    ...row.map((one) => h('button', one === step ? 'active' : '', time(one))),
    h('button', 'icon', icon(paths.down, 12)),
  );
}
const CANDLES = 'M6 3v4m0 8v6M3 7h6v8H3zM17 3v8m0 7v3m-3-10h6v7h-6z';

/** What stands in a box of this kind before it has anything to say. */
export function inBox(g: Group, { desk, who, market, times: all }: Known, { w }: Rect): HTMLElement {
  const own = desk.boxes[g.on]!,
    kind = own.kind as Kind,
    is = KINDS[kind],
    // The guest labels are plain words. Replay settings come with the app, outside this first paint.
    guest = who === null,
    panelName = (k: Kind) => (guest ? guestTitle(k) : undefined) ?? KINDS[k].name,
    coin = market.split(':').pop()!.split('-')[0]!,
    ring = h('i', { class: 'ring', 'data-link': String(own.link) }, own.link ? String(own.link) : ''),
    // Which market the others stand on is known only later.
    said = marks(Object.values(desk.boxes))(own)
      ? sends(kind)
        ? h(
            'button',
            'boxMark sends',
            own.link ? icon(paths.arrow, 10) : null,
            ring,
            h('b', '', own.link === 1 ? coin : own.link ? '' : 'Alone'),
          )
        : h('button', 'boxMark', ring, h('b', '', own.link === 1 ? coin : ''))
      : null,
    tabs =
      g.tabs.length > 1
        ? h(
            'div',
            'boxTabs',
            h(
              'div',
              'tabList',
              ...g.tabs.map((id) => {
                const kind = desk.boxes[id]!.kind as Kind;
                return h('button', id === g.on ? 'active' : '', h('span', '', kind === 'chart' ? '' : panelName(kind)));
              }),
            ),
          )
        : null,
    head = (name: string | Node, ...kids: readonly (Node | null)[]): HTMLElement =>
      h('div', 'head', said, tabs ?? (typeof name === 'string' ? h('b', '', name) : name), more(), ...kids);
  // A chart that stands for itself says nothing before its market is found, and neither does the real one.
  if (kind === 'chart' && own.link !== 1) return h('section', 'chart panel');
  switch (kind) {
    case 'strip':
      return h('section', 'strip panel', said, h('button', '', h('b', '', market), icon(paths.down, 13)));
    case 'chart': {
      const chosen = (own.chosen ?? {}) as { step?: unknown; style?: unknown; studies?: unknown },
        step = typeof chosen.step === 'string' ? chosen.step : '1h',
        plain = chosen.style === undefined || chosen.style === 'candles',
        studies = Array.isArray(chosen.studies) ? (chosen.studies as { key?: unknown; hidden?: unknown }[]) : [];
      return h(
        'section',
        'chart panel',
        h(
          'div',
          tabs ? 'tools tabbed' : 'tools',
          said,
          tabs,
          h('button', 'icon', plain ? icon(CANDLES, 15, '1.6') : null),
          times(all, step, w),
          w >= 640 ? h('button', studies.some((one) => one.key === 'ma20' && !one.hidden) ? 'active' : '', 'MA 20') : null,
          w >= 420 && !studies.length ? h('button', '', 'Indicators') : null,
          w >= 520 && !studies.length ? h('button', '', 'Draw') : null,
          grow(),
          w >= 440 ? tool(icon(paths.minus, 15)) : null,
          w >= 440 ? tool(icon(paths.plus, 15)) : null,
          more(),
        ),
      );
    }
    case 'watchlist': {
      const choose = [h('select', '', h('option', '', 'Watchlist')), icon(paths.down, 11)];
      return h(
        'section',
        'panel watch',
        h(
          'div',
          'head',
          said,
          ...(tabs ? [tabs] : choose),
          more(),
          ...(tabs ? choose : []),
          grow(),
          tool(icon(paths.list, 13)),
          tool(icon(paths.search, 15)),
        ),
        h('div', 'watchrow labels', h('span', '', 'Market'), h('i', 'trend'), h('span', '', 'Mark'), h('span', '', '24h')),
      );
    }
    case 'account': {
      const arrow = (): SVGElement => icon(paths.arrow, 13);
      return h(
        'section',
        'panel wallet',
        head(is.name, grow(), tool(icon(paths.expand, 13))),
        who === null
          ? h(
              'div',
              'guestAccount',
              h('span', '', 'No account open'),
              h('small', '', 'Prices, charts and books here are live.'),
              grow(),
              h('button', 'spread', 'Sign in', arrow()),
              h('button', 'spread', 'Create an account', arrow()),
            )
          : null,
      );
    }
    case 'book':
      return h('section', 'panel book', head(is.name), h('div', 'level labels', 'Price', h('span', '', 'Size'), h('span', '', 'Total')));
    case 'trades':
      return h(
        'section',
        'panel prints',
        head(
          h('div', 'tabs', h('button', 'active', 'Trades'), h('button', '', 'Large')),
          ...(tabs ? [grow(), h('button', '', 'Large')] : []),
        ),
      );
    case 'ticket':
      return h('section', 'panel ticket', head(is.name, grow()));
    default:
      return h('section', 'panel ledger', head(panelName(kind), grow()));
  }
}
