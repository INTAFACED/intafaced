import { describe, expect, it } from 'vitest';
import { stripRoomNotes, stripRoomNotesSource } from './strip-contracts.mjs';

const FILE = '/repo/apps/customer/src/app/feature-registry.ts';
const rooms = (assets, orders) => `import { orderNote } from './notes';
export const features = [
  {
    id: 'assets',
    label: 'Supported assets',
    paths: ['/uc/assets'],
    status: 'live',
    reason: ${assets.reason},
    unlock: ${assets.unlock},
    checked: ${assets.checked},
    waitsFor: 'custody withdrawals to be connected',
    needs: 'business',
    tab: 'money',
  },
  { id: 'orders', label: 'Orders', paths: ['/orders'], status: 'hidden', reason: ${orders.reason}, unlock: ${orders.unlock}, tab: 'trade' },
];
export const refusal = { status: 'refused', reason: 'said to a customer' };
`;
const written = rooms(
  { reason: "'svc-ledger, proven on main'", unlock: "'already live'", checked: "'Real-app journeys run 11655'" },
  { reason: 'orderNote', unlock: '`endpoint ${1} first`' },
);

describe('the notes on our rooms', () => {
  // Catches: a build step that takes a room's status, address or waiting reason out with its note, so a room hidden from customers opens to them; the page still builds.
  it('leave the customer build, and everything that opens or hides a room stays', () => {
    expect(stripRoomNotesSource(FILE, written)).toBe(
      rooms({ reason: "''", unlock: "''", checked: "''" }, { reason: 'orderNote', unlock: "''" }),
    );
  });

  // Catches: the notes missing from /dev/features on the local test stack, where we read them.
  it('stay in a local test build', () => {
    expect(stripRoomNotes({ VITE_LOCAL_TEST: '1' }).transform(written, FILE)).toBeNull();
  });
});
