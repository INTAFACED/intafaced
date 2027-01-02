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
    headline: 'Set up your trading desk',
    line: 'Track crypto, stocks, gold and oil\nside by side.',
    steps: [
      { title: 'Pick a layout', line: 'Choose from twelve layouts.', from: 0, to: 6.2 },
      { title: 'Add a widget', line: 'Charts, order book, trades and more.', from: 6.2, to: 11.6 },
      { title: 'Move and resize', line: 'Drag a widget to reposition it.', from: 11.6, to: 17.4 },
      { title: 'Save layout', line: 'Reopen it with a keyboard shortcut.', from: 17.4, to: 23.6 },
    ],
    shows:
      'A four-chart layout opens. Another chart and an order book are added, moved and resized. The layout is saved as Morning. Keyboard shortcuts switch desks and reopen Morning.',
    film: of(
      'desk',
      '53c40563ff1774774d54e0727502b812b7ff14c21a8b1a21c8d39fae8d87f017',
      '1ae8c34fcabfd48eef6fad491f6e7ac5c669e422a2e1a88bcaec93a4950b1150',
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
    headline: `Search with ${keys('mod+K')}`,
    line: `Search any market or paste a trade idea.`,
    steps: [
      { title: 'Build a desk', line: 'Open ten charts with one search.', from: 0, to: 4.6 },
      { title: 'Paste an idea', line: 'Review the draft order.', from: 4.6, to: 8.9 },
      { title: 'Move stop loss', line: 'Size adjusts. Est. loss stays at $100.', from: 8.9, to: 13.3 },
      { title: 'Check risk', line: 'Estimate the impact of a 4% drop.', from: 13.3, to: 20.8 },
    ],
    shows:
      'Search opens ten charts. Pasting a trade idea creates an unsent order. Moving the stop loss halves the size while the estimated loss stays at $100. Search then shows gold, a 3× Bitcoin chart with its order book and the estimated loss on a 4% drop. All six answers remain visible.',
    film: of(
      'search',
      'd8cc2fc7885b1ba3671cd8afc52d42476ff6cc925fc3124527952f32de9edcc5',
      '088df78c7d71671670e68d482df529f38f1fe31c234e03a58e58fa185671bbc1',
      searchFirst,
      searchLast,
    ),
    after: 'Try an example or type your own. Nothing is sent.',
    afterOwn: 'Type a request or pick an example. Orders require confirmation.',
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
    headline: 'Portfolio scenarios',
    line: 'Drag the slider to estimate your PnL.',
    steps: [
      { title: 'If everything falls', line: 'Gold hits its stop loss before Bitcoin.', from: 1.5, to: 6.8 },
      { title: 'If everything rises', line: 'Three hit take profit. Oil (CL) hits its stop loss.', from: 6.8, to: 9.9 },
    ],
    shows:
      'On Home, the slider moves from current prices to a 4% drop, then a 10% rise. The example account shows estimated balances, positions and coin values. Each position shows when its stop loss or take profit would trigger.',
    film: of(
      'home',
      '0467fc576d7333814ee7fe8e24fc04fdcb7847d97ac7555ae8348c97d04cadba',
      '52c8a8fa710fcce04d060fa905ef77ab0924db29f0b4c7079ad3177af64419cb',
      homeFirst,
      homeLast,
    ),
  },
  {
    id: 'markets',
    headline: 'What’s moving more than usual?',
    line: 'Compare daily moves across crypto, US stocks, gold and oil.',
    steps: [
      { title: 'Unusual moves', line: 'Natural gas moved 5.8× as much as usual.', from: 0, to: 3.5 },
      { title: 'Open chart', line: 'Compare today with a typical day.', from: 3.5, to: 6.2 },
      { title: 'Set a price alert', line: 'Drag the line to the alert price.', from: 6.2, to: 10.4 },
    ],
    shows:
      'Markets sorts coins, stocks, gold and oil by the size of today’s move relative to a typical day. On the natural gas chart, dragging a line sets a price alert. It appears in Alerts.',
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
    headline: 'View Hyperliquid trades',
    line: 'Read-only example. Paste a public address. No key required.',
    steps: [
      { title: 'Paste your address', line: 'Your trades appear on the charts.', from: 0, to: 6.05 },
      { title: 'What can hurt me?', line: 'SOL has no stop loss. A 10% rise could cost $546.', from: 6.05, to: 10 },
    ],
    shows:
      'Pasting a public address in Search shows five positions with entry prices, stop losses and take profits on the charts. A risk check flags the position without a stop loss.',
    film: of(
      'trades',
      'a5f4ccd82250a6ba4d14ec89bfa81d4dc55d5a226a49e1b528bf22a5241cef20',
      '2eafb17c65c5b5511e4e49ac4609d0ff82e0572e08220d31937349f134268168',
      tradesFirst,
      tradesLast,
    ),
  },
];
