import { defineCopy } from '../../../../shared/i18n';

const words = {
  Key: 'What’s new',
  'Key unseen': 'What’s new, unread',
  Title: 'What’s new on the desk',
  'chart-first title': 'The desk opens on its chart',
  'chart-first body':
    'On a phone and on a wide screen the chart comes first. On a phone the rest of the bar is one tap away in the Desk menu.',
  'watchlists title': 'Named watchlists',
  'watchlists body': 'Add your own watchlists in Markets and name them. Each market row has its own menu.',
  'option-chart title': 'An option’s own chart',
  'option-chart body': 'Pick an option contract and the chart shows that contract.',
  'option-chain title': 'The option chain’s controls',
  'option-chain body': 'The chain shows each contract’s delta, and pressing a row fills the order ticket.',
  'futures-desk title': 'Futures on the new desk',
  'futures-desk body': 'Futures open on this desk, with its layouts, panels and order ticket.',
} as const;
export const deskNewsCopy = defineCopy('trade.perps.news', words);

type NewsId = keyof typeof words extends infer W ? (W extends `${infer Id} title` ? Id : never) : never;

export type DeskNewsEntry = { readonly id: NewsId; readonly date: `${number}-${number}-${number}` };

export const DESK_NEWS: readonly DeskNewsEntry[] = [
  { id: 'chart-first', date: '2026-12-04' },
  { id: 'watchlists', date: '2026-12-04' },
  { id: 'option-chart', date: '2026-12-04' },
  { id: 'option-chain', date: '2026-12-04' },
  { id: 'futures-desk', date: '2026-12-04' },
];
