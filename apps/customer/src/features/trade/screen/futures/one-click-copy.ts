import { defineCopy } from '../../../../shared/i18n';

export const oneClickCopy = defineCopy('trade.futures.venue.one_click', {
  'One-click': 'One-click',
  'One-click trading': 'One-click trading',
  'One-click on': 'When the key says “now”, one press sends a limit order of up to ${max}. Otherwise it opens the review.',
  'Waits for session': 'On, once your trading session has started. Until then orders open their review.',
  'Waits for fee': 'On, once your wallet has allowed our builder fee. Your next order asks for it in its review.',
  'Waits for limits': 'Your own trading limits are reached or can’t be read, so orders open their review.',
  'Turn on title': 'Turn on one-click trading?',
  'Turn on says':
    'When this is on, one press sends a plain limit order of up to ${max} straight to the exchange without the review; every other order still opens its review first.',
  'Keep it off': 'Keep it off',
  'Turn it on': 'Turn it on',
  'Key now': '{does} now',
  'Not sent changed': 'Not sent: the ticket changed while your order was being checked. Press again to send it.',
  'Not sent left': '{symbol}: your order was not sent, because you left its ticket while it was being checked.',
});
