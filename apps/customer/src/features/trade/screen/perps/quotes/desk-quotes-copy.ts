import { defineCopy } from '../../../../../shared/i18n';

/** English source only. The desk's quotes panel (the desk contract's first slice). */
export const deskQuotesCopy = defineCopy('trade.perps.quotes', {
  Quotes: 'Quotes',
  Market: 'Market',
  Last: 'Last',
  Change: '24h',
  Bid: 'Bid',
  Ask: 'Ask',
  Delayed: '(delayed)',
  Halted: 'halted',
  Size: 'size {size}',
  Unavailable: 'Quotes are unavailable: {reason}',
});
