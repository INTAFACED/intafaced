import { defineCopy } from '../../../../shared/i18n';

export const oneClickCopy = defineCopy('trade.futures.venue.one_click', {
  'One-click': 'One-click',
  'One-click trading': 'One-click trading',
  'One-click on': 'One press sends when the key ends in “now”.',
  'Waits for session': 'Not active yet: start a trading session first.',
  'Waits for fee': 'Not active yet: allow our builder fee in your next review.',
  'Waits for limits': 'Not active: your own limits are reached or can’t be read.',
  'Turn on title': 'Turn on one-click trading for perpetuals?',
  'Turn on says':
    'When the ticket’s key ends in “now”, one press on it sends your limit order, up to ${max}, straight to the exchange without the review; every other order still opens its review first.',
  'Keep it off': 'Keep it off',
  'Turn it on': 'Turn it on',
  'Key now': '{does} now',
  'Not sent changed': 'Not sent: the ticket changed while your order was being checked. Press again to send it.',
  'Not sent left': '{symbol}: your order was not sent, because you left its ticket while it was being checked.',
});
