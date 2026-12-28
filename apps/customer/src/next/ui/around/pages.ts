/** What the window shows, page by page: its words, and the film each of them goes with. The films are the real app with an example account. */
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
  /** Without one their own living desk stands in its place. */
  readonly film?: Film;
  /** What they may say themselves, in the desk's real search line. Each works for whoever has no account. */
  readonly tries?: readonly string[];
}
export interface Film {
  /** Smallest first. The first one that this machine plays without effort is taken. */
  readonly files: readonly { readonly type: string; readonly src: string }[];
  /** Its first and its finished picture. */
  readonly first: string;
  readonly last: string;
}
const of = (av1: string, h264: string, first: string, last: string): Film => ({
  files: [
    { type: 'video/mp4; codecs="av01.0.13M.08"', src: av1 },
    { type: 'video/mp4; codecs="avc1.640034"', src: h264 },
  ],
  first,
  last,
});
import deskAv1 from './films/desk.av1.bin?url';
import deskH264 from './films/desk.h264.bin?url';
import deskFirst from './films/desk.first.webp?url';
import deskLast from './films/desk.last.webp?url';

export const PAGES: readonly Page[] = [
  {
    id: 'desk',
    headline: 'Your desk, your way',
    line: 'Crypto, stocks, gold and oil,\nset up the way you trade.',
    steps: [
      { title: 'Pick a layout', line: 'Eight are ready, for every way to trade.', from: 0, to: 6.2 },
      { title: 'Add a widget', line: 'Charts, order book, trades and more.', from: 6.2, to: 11.6 },
      { title: 'Move and resize', line: 'Drag it. Everything else makes room.', from: 11.6, to: 17.4 },
      { title: 'Save it', line: 'Your own desk, back with one key.', from: 17.4, to: 21.2 },
    ],
    shows:
      'A trading desk. A layout is picked from a list and four charts take their places. A second chart and an order book are added, moved and made larger, and the desk is saved under the name Morning.',
    film: of(deskAv1, deskH264, deskFirst, deskLast),
  },
  {
    id: 'search',
    headline: 'Just type it',
    line: 'One line finds, builds and\nanswers. Try one.',
    steps: [],
    shows: 'Your own desk, with live prices.',
    tries: ['gold', '10 charts majors 15m', 'btc 1m 15m 4h with book'],
  },
];
