import { expect, it } from 'vitest';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import type { ApiClient } from '../../../shared/api';
import { myData } from './my-data';

const ME = '018f3b7a-0000-7000-8000-000000000001',
  OTHER = '018f3b7a-0000-7000-8000-00000000000f',
  LETTER = '1a2b3c4d-0000-4000-8000-000000000002',
  AT = '2027-01-01T10:00:00.000Z';
const session = (device: string) => ({
  id: LETTER,
  familyId: LETTER,
  device,
  userAgent: null,
  ip: '10.0.*.*',
  country: 'ID',
  createdAt: AT,
  lastUsedAt: AT,
});
const line = (body: string, visibility: string) => ({
  id: body,
  ticketId: LETTER,
  authorId: OTHER,
  authorRole: 'operator',
  visibility,
  body,
  createdAt: AT,
});
/** What each service answers the person who is signed in. */
const ANSWERS: Readonly<Record<string, unknown>> = {
  'identity.handle.get': { handle: 'nia', discoverable: true, changesUsed: 0, changeCap: null, changesLeft: null },
  'identity.signinMethods': {
    password: true,
    emailCode: { on: true, address: 'nia@example.com', proved: true },
    passkeys: 1,
    wallets: [],
    providers: [],
    phone: null,
  },
  'identity.listPasskeys': {
    passkeys: [{ credentialId: 'the-credential', label: 'Pixel', createdAt: AT, lastUsedAt: null }],
    secondStep: false,
  },
  'identity.trustedDevices.list': {
    check: 'on',
    devices: [{ id: LETTER, label: 'Chrome', firstSeenAt: AT, lastSeenAt: AT, trustedUntil: null }],
  },
  'identity.securityLog': { events: [{ kind: 'signed_in', at: AT, userAgent: null, label: null }] },
  'support.listMine': [{ id: LETTER, userId: ME, category: 'account', subject: 'Hello', body: 'Hello', status: 'resolved', createdAt: AT }],
  'support.listComments': [line('We looked.', 'public'), line('She called twice.', 'internal')],
  'notify.notify.alerts': {
    items: [{ userId: ME, marketId: 'BTC-PERP', targetPrice: '100000.5', webhookUrl: 'https://example.com/a-key' }],
  },
};
function services(other: Readonly<Record<string, unknown>> = {}) {
  const pages = [
    { userId: ME, sessions: [session('Laptop')], nextCursor: 'next' },
    { userId: ME, sessions: [session('Phone')], nextCursor: null },
  ];
  const call = async ({ name }: ProcedureRecord, _input: unknown, options?: { accept?(data: unknown): boolean }) => {
    const data = name in other ? other[name] : name === 'identity.listSessions' ? pages.shift() : ANSWERS[name];
    if (data === null || (options?.accept && !options.accept(data))) return { ok: false, reason: 'refused', message: 'no' };
    return { ok: true, data };
  };
  return { call: call as unknown as ApiClient['call'] } as ApiClient;
}

it('is one file with all of it, to the digit, and with nothing that opens anything', async () => {
  const file = await myData(services(), () => ME, new Date(AT));
  if ('refused' in file) throw new Error(file.words);
  expect(file.name).toBe('intafaced-account-2027-01-01.json');
  expect(JSON.parse(file.text)).toMatchObject({
    account: { id: ME, name: 'nia' },
    signIn: { email: 'nia@example.com', passkeys: [{ label: 'Pixel' }] },
    signedInNow: [{ device: 'Laptop' }, { device: 'Phone' }],
    signInsAndChanges: [{ kind: 'signed_in' }],
    letters: [{ words: 'Hello', answers: [{ by: 'INTAFACED', words: 'We looked.' }] }],
    priceAlerts: [{ market: 'BTC-PERP', price: '100000.5' }],
    mayHaveMore: [],
  });
  for (const never of ['She called twice.', 'the-credential', 'a-key']) expect(file.text).not.toContain(never);
});

// Catches: a file with another person in it, whichever service answered about the wrong one.
it.each([
  ['identity.listSessions', { userId: OTHER, sessions: [session('Theirs')], nextCursor: null }],
  [
    'support.listMine',
    [{ id: LETTER, userId: OTHER, category: 'account', subject: 'Theirs', body: 'Theirs', status: 'open', createdAt: AT }],
  ],
  ['support.listComments', [{ ...line('Theirs', 'public'), ticketId: OTHER }]],
  ['notify.notify.alerts', { items: [{ userId: OTHER, marketId: 'ETH-PERP', targetPrice: '1' }] }],
])('makes no file when %s is about somebody else', async (name, theirs) => {
  expect(await myData(services({ [name]: theirs }), () => ME)).toMatchObject({ refused: 'next.data_unread' });
});

// Catches: one account's file saved after another one was opened in the meantime, and a file that leaves out what couldn't be read.
it('makes no file when another account is open at the end, or when a part is missing', async () => {
  let asked = 0;
  expect(await myData(services(), () => (asked++ ? OTHER : ME))).toMatchObject({ refused: 'next.other_account' });
  expect(await myData(services(), () => null)).toMatchObject({ refused: 'next.other_account' });
  expect(await myData(services({ 'identity.securityLog': null }), () => ME)).toMatchObject({ refused: 'next.data_unread' });
});
