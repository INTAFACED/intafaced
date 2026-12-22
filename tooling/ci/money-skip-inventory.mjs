export const MONEY_PATH_ROOTS = [
  'services/svc-trade',
  'services/svc-pay',
  'services/svc-p2p',
  'services/svc-token',
  'services/svc-market',
  'services/svc-ws',
  'packages/ledger-client',
];

/**
 * @type {{file: string, kind: 'infra-journalled' | 'private-probe' | 'pending' | 'opaque', why: string}[]}
 */
export const MONEY_SKIP_REGISTER = [];
