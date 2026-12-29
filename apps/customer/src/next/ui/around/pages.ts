/** What the window shows, page by page: its words, and the film each of them goes with. The films are the real app with an example account. */
import { keys } from '../../base/keys.ts';
import deskFirst from './films/desk.first.webp?url';
import deskLast from './films/desk.last.webp?url';
import searchFirst from './films/search.first.webp?url';
import searchLast from './films/search.last.webp?url';
import homeFirst from './films/home.first.webp?url';
import homeLast from './films/home.last.webp?url';
import marketsFirst from './films/markets.first.webp?url';
import marketsLast from './films/markets.last.webp?url';
import tradesFirst from './films/trades.first.webp?url';
import tradesLast from './films/trades.last.webp?url';

export interface Step {
  readonly title: string;
  readonly line: string;
  /** In seconds of the film. */
  readonly from: number;
  readonly to: number;
}
export interface Page {
  readonly id: string;
  readonly headline: string;
  readonly line: string;
  readonly steps: readonly Step[];
  /** What the film shows, for whoever can't see it. */
  readonly shows: string;
  readonly film: Film;
  /** Its line once the finished picture stands there: what they can do with it now. */
  readonly after?: string;
  /** The same for somebody who is signed in, and could go on to an order from there. */
  readonly afterOwn?: string;
  /** What they may say themselves, in the desk's real search line. Each works for whoever has no account. */
  readonly tries?: readonly Try[];
  /** The keys that are seen in it, by the names they have on the keyboard in front of them. */
  readonly keys?: readonly Keys[];
  /** Where in its finished picture the next page begins: that place grows into the next one's first picture. */
  readonly opens?: Try['at'];
}
export interface Keys {
  /** As `cap` in `base/keys.ts` names them. */
  readonly names: readonly string[];
  /** `over`: over the first cap of a press that is in the film, which was made on a Mac. `pressed`: a press the film leaves room for. `field`: the small ones at the end of its search line. */
  readonly as: 'over' | 'pressed' | 'field';
  /** In points of the film: its corner, its middle, and the middle of its right side. */
  readonly at: readonly [number, number];
  /** From when to when, in seconds of the film. */
  readonly seen: readonly (readonly [number, number])[];
}
export interface Try {
  /** `{-1.5}`: a price of its market this many percent away, as it is when they press. */
  readonly words: string;
  /** The market of those prices. */
  readonly of?: string;
  /** Where its answer stands in the film's finished picture, in points from its corner: x, y, width, height. Pressed there, it is asked for real. */
  readonly at: readonly [number, number, number, number];
  /** It comes in one piece, as from a chat. */
  readonly pasted?: true;
  /** It asks about their own trades: whoever has none here is led to the next page, which shows it. */
  readonly own?: true;
}
/**
 * Where the films lie on the app's own origin. They are in no repository, and where they are missing the finished picture stands there with every word.
 * Each file carries the SHA-256 of its bytes in its name, and `film.ts` plays no others.
 */
const FILMS = '/film/try/onboarding/';
/** In `films/` lies `*.frames.webp` of each: the film as still pictures, for whoever reads a change to it. The app never loads that one. */
export interface Film {
  /** Smallest first. The first one that this machine plays without effort is taken. */
  readonly files: readonly { readonly type: string; readonly src: string; readonly sha256: string }[];
  /** Its first and its finished picture. */
  readonly first: string;
  readonly last: string;
}
/** What a fall would cost, in the last picture of the search page. Home goes on from there. */
const WHAT_IF: Try['at'] = [749, 438, 291, 174];
const file = (name: string, sha256: string, type: string): Film['files'][number] => ({
  type,
  sha256,
  src: `${FILMS}${name}.${sha256}.mp4`,
});
const of = (name: string, av1: string, h264: string, first: string, last: string): Film => ({
  files: [file(`${name}.av1`, av1, 'video/mp4; codecs="av01.0.13M.08"'), file(`${name}.h264`, h264, 'video/mp4; codecs="avc1.640034"')],
  first,
  last,
});

export const PAGES: readonly Page[] = [
  {
    id: 'desk',
    headline: 'Your desk, your way',
    line: 'Crypto, stocks, gold and oil,\nset up the way you trade.',
    steps: [
      { title: 'Pick a layout', line: 'Eight are ready, for every way to trade.', from: 0, to: 6.2 },
      { title: 'Add a widget', line: 'Charts, order book, trades and more.', from: 6.2, to: 11.6 },
      { title: 'Move and resize', line: 'Drag it. Everything else makes room.', from: 11.6, to: 17.4 },
      { title: 'Save it', line: 'Your own desk, back with one key.', from: 17.4, to: 23.6 },
    ],
    shows:
      'A trading desk. A layout is picked from a list and four charts take their places. A second chart and an order book are added, moved and made larger, and the desk is saved under the name Morning. One key opens another desk, and one key brings Morning back.',
    film: of(
      'desk',
      '82de85069d03f4914c3cd92d1fd168810180cdee244a13aee4d1acf0e3360d40',
      '86bee9f3a2a07984cf9dc4519746df4e29fa8c42cc2fef58e71bb4016988229d',
      deskFirst,
      deskLast,
    ),
    keys: [
      {
        names: ['alt'],
        as: 'over',
        at: [361.6, 402.2],
        seen: [
          [21.24, 22.26],
          [22.64, 23.66],
        ],
      },
    ],
  },
  {
    id: 'search',
    headline: `${keys('mod+K')} does it for you`,
    line: `Press ${keys('mod+K')} anywhere. Type a few words or paste a trade idea.`,
    steps: [
      { title: 'Build a desk', line: 'Ten live charts from one short line.', from: 0, to: 4.6 },
      { title: 'Paste an idea', line: 'A pasted message becomes a draft.', from: 4.6, to: 8.9 },
      { title: 'Move the stop', line: 'Size changes. Estimated loss stays at $100.', from: 8.9, to: 13.3 },
      { title: 'Ask anything', line: 'Prices, desks, what-ifs. One line.', from: 13.3, to: 20.8 },
    ],
    shows:
      'The search line over the desk. A few words bring ten live charts. A trade idea is pasted from a chat and stands there to be checked, with nothing sent. Its stop is pulled down on the chart: the size halves and the estimated loss stays at $100. Then gold, Bitcoin at three times beside its order book, and what a fall of four percent would cost. At the end all six answers stand together.',
    film: of(
      'search',
      '02af42f490a14065b5b4be9b4f916c1c4dbd38115277d54467310eed0cc713ff',
      '676ef0be12289c9139074c40f4dfc14c4a774128ec45ec086e2501a17bed58df',
      searchFirst,
      searchLast,
    ),
    after: 'Try an example or type your own. Nothing is sent.',
    afterOwn: 'Try one or type your own. Nothing is sent until you confirm.',
    opens: WHAT_IF,
    keys: [
      { names: ['mod', 'k'], as: 'pressed', at: [520, 568], seen: [[0.2, 0.95]] },
      {
        names: ['mod', 'k'],
        as: 'field',
        at: [1012, 35],
        // It makes room for Enter each time that is pressed.
        seen: [
          [1.1, 2.25],
          [2.75, 6.12],
          [6.62, 14.75],
          [15.15, 16.4],
          [16.8, 18.1],
          [18.5, Infinity],
        ],
      },
    ],
    tries: [
      { words: '', at: [12, 12, 1016, 46] },
      { words: '10 charts majors 15m', at: [0, 58, 1040, 128] },
      { words: '🚀 LONG $ETH SL {-1.5} TP {3.2} risk $100', of: 'ETH', at: [0, 186, 310, 252], pasted: true },
      { words: 'long eth risk $100 stop {-3} target {3.2}', of: 'ETH', at: [310, 186, 730, 252] },
      { words: 'gold', at: [0, 438, 239, 174] },
      { words: 'btc 1m 15m 4h with book', at: [239, 438, 510, 174] },
      { words: 'what if everything falls 4%', at: WHAT_IF, own: true },
    ],
  },
  {
    id: 'home',
    headline: 'Everything you have, in one place',
    line: 'Slide one line and see what you’d gain or lose.',
    steps: [
      { title: 'If everything falls', line: 'Gold stops first, then Bitcoin.', from: 1.5, to: 6.8 },
      { title: 'If everything rises', line: 'Three reach their target. Oil (CL) stops.', from: 6.8, to: 9.9 },
    ],
    shows:
      'Home, with an example account. A hand slides along one line from now to four percent lower and then to ten percent higher. What everything is worth, every open trade and every coin move with it, and each trade says when it would be stopped or reach its target.',
    film: of(
      'home',
      '6dee17ee736ec969b90e22ba544157016caec73c6eacd0fd49ef5f3999b52788',
      '659f9093221ac9e17a1676a9525306385309d280b0de0dc6bdeb654ac133489b',
      homeFirst,
      homeLast,
    ),
  },
  {
    id: 'markets',
    headline: 'What’s moving more than usual?',
    line: 'Coins, US stocks, gold and oil, measured against their usual day.',
    steps: [
      { title: 'What moves', line: 'Natural Gas: 5.8 times its usual day.', from: 0, to: 3.5 },
      { title: 'Open it', line: 'Its chart, and how it usually moves.', from: 3.5, to: 6.2 },
      { title: 'Tell me when', line: 'Pull the line to your price.', from: 6.2, to: 10.4 },
    ],
    shows:
      'Markets. One press sorts coins, stocks, gold and oil by how far they move today against their usual day. Natural gas is opened, with its chart and how it usually moves. An alert is pulled to a price on the chart and set, and it stands in the list of alerts.',
    film: of(
      'markets',
      'dc56f58c3814a947a5865d4c8c92718e01faf8d2d8e7d7911c195e43a94bb4d3',
      '51eeaf8ce6ced7f30db1217a17003b941ae8a1370876927f77dff44cb1a70f99',
      marketsFirst,
      marketsLast,
    ),
  },
  {
    id: 'trades',
    headline: 'It knows your trades',
    line: 'Paste a public Hyperliquid address. No key needed. Example, view only.',
    steps: [
      { title: 'Paste your address', line: 'Your trades appear on the charts.', from: 0, to: 6.05 },
      { title: 'What can hurt me?', line: 'SOL has no stop. A 10% rise would cost $531.', from: 6.05, to: 10 },
    ],
    shows:
      'A desk without an account. A public address is pasted into the search line, and the desk fills: five open trades in the table, their entries, stops and targets on the charts. Asked what can hurt it, the app points at the one trade that has no stop.',
    film: of(
      'trades',
      'eb34145f62e49e03f7b59782e041327d50d752f520aaab696a85b7d2b8a53f3d',
      'c60f1f90f9223a4f2fdd5a784ce5482bc47e10ee8861a077ee58be419ec24084',
      tradesFirst,
      tradesLast,
    ),
  },
];
