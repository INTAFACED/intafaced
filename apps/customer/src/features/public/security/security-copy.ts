import { defineCopy } from '../../../shared/i18n';

/** English source only. Each protection's line is its agreed wording; the page never says more than its live check proves. */
export const securityCopy = defineCopy('public-security', {
  title: 'Security',
  lead: 'The post-quantum protections INTAFACED has. Each one is listed only while a live check proves it, and is taken off the moment its check stops passing.',
  protectionsTitle: 'Post-quantum protections',
  'tls-inbound': 'Connections to INTAFACED use hybrid post-quantum key exchange (X25519MLKEM768)',
  'tls-outbound': 'Our servers’ connections to the venue and partners use it too',
  'passkeys-mldsa': 'Post-quantum passkeys (ML-DSA) are accepted',
  'sensitive-actions-hybrid': 'Sensitive account actions carry a hybrid post-quantum signature',
  'pq-account-withdrawal': 'Post-quantum account: moving money out needs a post-quantum (SLH-DSA, FIPS 205) signature',
  testnetUntilAudited: 'Testnet until audited.',
  checkedAt: 'Last checked {at}',
  noneTitle: 'No protection is listed right now',
  noneBody: 'A protection is listed here only while its live check passes. None passes at the moment.',
  offTitle: 'This page is not published',
  offBody: 'There is no published content available for this address.',
  unreachableTitle: 'Couldn’t load this page',
  unreachableBody: 'Nothing here should be read as protected or unprotected until it loads.',
  retry: 'Try again',
});
