import { defineCopy } from '../../../shared/i18n';

// English source only; other languages fall back to English. The help article on deposits and withdrawals: the
// venue's own terms as it publishes them now, each "not published" when it gives none. No figure here is ours or made up.
export const moneyTermsCopy = defineCopy('help-money-terms', {
  title: 'What the venue publishes now',
  lead: 'You move USDC between your own wallet and your own venue account. INTAFACED holds none of it and moves none of it, so every figure below is the venue’s.',
  loading: 'Reading the venue’s deposit and withdrawal terms…',
  depositTitle: 'Depositing',
  withdrawTitle: 'Withdrawing',
  network: 'Network',
  asset: 'Asset',
  minimum: 'Smallest deposit the venue credits',
  depositFee: 'Fee',
  depositFeeLine: 'The network fee your wallet shows before you send. The venue publishes no deposit fee, and INTAFACED takes none.',
  depositTime: 'Time',
  confirmations: 'Credited once the network confirms it {count} times',
  withdrawFee: 'The venue’s fee',
  networkFee: 'Network fee',
  withdrawTime: 'Time',
  arrival: 'About {minutes} min, as the venue says',
  amount: '{amount} {asset}',
  notPublished: 'not published by the venue',
  noRoute: 'The venue publishes no deposit route now, so nothing can be deposited.',
  off: 'Deposits and withdrawals on your own venue account are off on this service now, so the venue publishes no network, minimum, fee or time here.',
  down: 'The venue is not answering now, so its deposit and withdrawal terms cannot be shown.',
  unread: 'The venue’s deposit terms could not be read just now, so none is shown.',
  feesUnread: 'The venue’s withdrawal terms could not be read just now, so none is shown.',
});
