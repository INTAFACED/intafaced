import { defineCopy } from '../../shared/i18n';

const messages = {
  side: 'The chosen key, its limits and how to keep keys safe',
  sub: 'Keys your own programs and agents use. Each one reaches only what it is given.',
  statLive: 'Live keys',
  statLiveOf: '{live} of {limit}',
  statAgents: 'Agent keys',
  statUnused: 'Never used',
  statEnding: 'End within 30 days',
  statClosed: 'Revoked or ended',
  unknown: 'Not known',
  rights: 'Rights',
  canDo: 'Can do',
  from: 'Calls from',
  onlyFrom: 'Only {ips}',
  account: 'Reaches',
  calls: 'Calls on record',
  callsUnread: 'Not known',
  open: 'Open key settings',
  revokeThis: 'Revoke this key',
  pick: 'Choose a key in the table to see it here.',
  noKeys: 'No key yet. When you make one, its rights, addresses and calls show here.',
  formSide: 'What this key can and can’t do, and how to keep it safe',
  stepKey: 'The key',
  willTitle: 'What this key can and can’t do',
  willCan: 'It can',
  willCannot: 'It cannot, as set now',
  ticked: { one: '{count} permission', other: '{count} permissions' },
  reaches: 'Reaches',
  detailSide: 'What this key is and what it may do',
} as const;

export const apiKeysDeskCopy = defineCopy('account.api-keys-desk', messages);
