import { describe, expect, it } from 'vitest';
import { roomFrame, type LegacyArea } from './LegacyRoom';
import { rooms } from './navigation';

// Issue 14327: every room reached through LegacyRoom (no screen of its own, not a redirect) draws on the kit, so none
// renders in the old wrapper (`.legacy-room`) and its element sheet. The last 12 to move: the Academy readers, the
// two quoted-order addresses, repeat buy and the address approval page.
const AREAS: ReadonlySet<string> = new Set<LegacyArea>(['money', 'trade', 'pay', 'more', 'person']);
const sample = (path: string) => path.replace(/:[A-Za-z]+/g, 'x1').replace('*', 'a/b');

describe('no room renders in the old wrapper (#14327)', () => {
  const reached = rooms.filter((room) => !room.screen && !room.alias && AREAS.has(room.area));

  it('reaches the rooms LegacyRoom renders', () => {
    expect(reached.length).toBeGreaterThan(50);
  });

  for (const room of reached) {
    it(`${room.path} renders outside .legacy-room`, () => {
      expect(roomFrame(room.area as LegacyArea, sample(room.path))).not.toMatch(/legacy-room/);
    });
  }

  it.each([
    ['more', '/academy/learning/course/c1'],
    ['more', '/academy/learning/course/c1/assignment/i1'],
    ['more', '/academy/programmes/p1'],
    ['more', '/academy/rooms/discussion/c1'],
    ['more', '/academy/rooms/discussion/c1/p1'],
    ['more', '/academy/rooms/messages/m1'],
    ['more', '/academy/certificates/verify/cert-1'],
    ['more', '/academy/intro'],
    ['trade', '/otc/tradeInfo?quoteId=q1'],
    ['trade', '/otc/trade/a/b'],
    ['money', '/portfolio/BTC/repeat-buy'],
    ['money', '/approveAddress?token=t1'],
  ] as const)('%s room %s draws in .desk-room', (area, path) => {
    expect(roomFrame(area, path)).toBe('desk-room');
  });

  it('keeps each area frame of its own', () => {
    expect(roomFrame('money', '/uc/withdraw')).toBe('money-room');
    expect(roomFrame('more', '/quant')).toBe('desk-room algo-room');
    expect(roomFrame('money', '/bank/cards')).toBe('bank-room');
    expect(roomFrame('pay', '/pay/invoices')).toBe('pay-room');
    // A Pay address outside `/pay/` that no kit row names.
    expect(roomFrame('pay', '/no-such-pay-room')).toBe('if-business');
  });
});
