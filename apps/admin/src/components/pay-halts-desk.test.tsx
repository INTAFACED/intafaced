import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PayHaltState } from '@intafaced/contracts';
import { PayHaltsDeskView, type PayHaltsViewProps } from './pay-halts-desk';
import type { PayHaltsRead } from '@/lib/pay-halts/types';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const state = (over: Partial<PayHaltState> = {}): PayHaltState => ({
  scope: 'intake',
  target: { level: 'global' },
  halted: false,
  reason: null,
  source: null,
  actorUserId: null,
  version: '0',
  changedAt: null,
  ...over,
});
const read = (over: Partial<PayHaltsRead> = {}): PayHaltsRead => ({
  asOf: '2026-10-17T03:00:00.000Z',
  status: {
    kind: 'ok',
    data: {
      readable: true,
      autoTrip: { enabled: false, consecutiveFailures: null },
      states: [
        state(),
        state({
          scope: 'payout',
          halted: true,
          reason: 'rail incident',
          version: '3',
          actorUserId: OTHER,
          source: 'operator',
          changedAt: '2026-10-17T01:00:00.000Z',
        }),
      ],
    },
  },
  pending: { kind: 'ok', data: { proposals: [], nextCursor: null } },
  history: { kind: 'ok', data: [] },
  ...over,
});
const base: PayHaltsViewProps = {
  read: read(),
  userId: ME,
  loading: false,
  scope: 'intake',
  level: 'global',
  targetId: '',
  reason: '',
  confirm: '',
  busy: false,
  reply: null,
  picked: null,
  onRead: () => undefined,
  onScope: () => undefined,
  onLevel: () => undefined,
  onTargetId: () => undefined,
  onReason: () => undefined,
  onConfirm: () => undefined,
  onSubmit: () => undefined,
  onPick: () => undefined,
};
const render = (over: Partial<PayHaltsViewProps> = {}) => renderToStaticMarkup(<PayHaltsDeskView {...base} {...over} />);

describe('the halts and their time', () => {
  it('lists each halt with who set it and since when, and states the read time', () => {
    const html = render();
    expect(html).toContain('As of 03:00:00 UTC');
    expect(html).toContain('HALTED');
    expect(html).toContain('rail incident');
    expect(html).toContain('Paying out');
  });
  it('does not claim payment intake is running when the halt store is unreadable', () => {
    const html = render({
      read: read({
        status: { kind: 'ok', data: { readable: false, autoTrip: { enabled: false, consecutiveFailures: null }, states: [] } },
      }),
    });
    expect(html).not.toContain('Right now: Taking payments for Everyone (global) is running');
    expect(html).toContain('Right now: Taking payments for Everyone (global) cannot be read, so it counts as halted.');
  });
});



