import { describe, expect, it } from 'vitest';
import { jointWatermark, type RestoreWatermarkRead } from './ops-restore-watermarks.js';

const cutOff = '2026-10-20T12:00:00.000Z';
const read = (
  service: RestoreWatermarkRead['service'],
  position: string,
  lastWriteAt: string | null = '2026-10-20T11:00:00.000Z',
): RestoreWatermarkRead => ({
  service,
  kind: 'seq',
  position,
  integrity: null,
  lastWriteAt,
  readAt: '2026-10-20T12:01:00.000Z',
});
const stamps = [
  { service: 'ledger', watermark: '10' },
  { service: 'identity', watermark: '7' },
  { service: 'bank', watermark: '3' },
  { service: 'pay', watermark: '99' },
];
const reads = [read('ledger', '10'), read('identity', '7'), read('bank', '3'), read('pay', '99')];

describe('jointWatermark', () => {
  it('refuses a read whose integrity differs from a stamped one, though its position matches (#7044)', () => {
    const stamped = stamps.map((s) => (s.service === 'identity' ? { ...s, integrity: 'digest-before' } : s));
    const revoked = reads.map((r) => (r.service === 'identity' ? { ...r, integrity: 'digest-after' } : r));
    const r = jointWatermark({ cutOff, stamps: stamped, reads: revoked });
    expect(r.agree).toBe(false);
    expect(r.services[1]).toMatchObject({ service: 'identity', ok: false, reason: 'integrity_differs', stamp: '7', position: '7' });
    expect(
      jointWatermark({
        cutOff,
        stamps: stamped,
        reads: reads.map((x) => (x.service === 'identity' ? { ...x, integrity: 'digest-before' } : x)),
      }).agree,
    ).toBe(true);
  });
  it('refuses a read with no integrity when the stamp has one (#7044)', () => {
    const stamped = stamps.map((s) => (s.service === 'identity' ? { ...s, integrity: 'digest-before' } : s));
    expect(jointWatermark({ cutOff, stamps: stamped, reads }).services[1]?.reason).toBe('integrity_differs');
  });
  it('judges no integrity on a stamp recorded without one', () => {
    const drifted = reads.map((r) => ({ ...r, integrity: 'anything' }));
    expect(jointWatermark({ cutOff, stamps: stamps.map((s) => ({ ...s, integrity: null })), reads: drifted }).agree).toBe(true);
  });
});


