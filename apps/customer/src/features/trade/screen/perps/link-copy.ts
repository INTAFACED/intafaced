import { defineCopy } from '../../../../shared/i18n';

export const linkCopy = defineCopy('trade.perps.link', {
  'Rows shown': 'Rows shown',
  'All short': 'All',
  'All markets': 'All markets',
  'This market': 'This market, {symbol}, follows its link group',
  'Rows filtered': {
    one: 'Showing {asset} only, {count} row hidden',
    other: 'Showing {asset} only, {count} rows hidden',
  },
  'Show every market': 'Show every market',
  'Rows hidden': {
    one: '{asset} only · {count} row hidden',
    other: '{asset} only · {count} rows hidden',
  },
  'Show all': 'Show all',
  'No market funding': 'No funding payments on {asset}.',
  'No market fills': 'You don’t have any {asset} fills.',
  'Pick market row': 'Show {symbol} in its link group',
  'Share drawings': 'Share drawings with linked charts',
});
