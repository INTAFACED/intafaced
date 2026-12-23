import { describe, expect, it } from 'vitest';
import { jointWatermark, jointWatermarkAsOf, nextRestoreStep, type RestoreWatermarkRead } from './ops-restore-watermarks.js';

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
  it('names a differing position', () => {
    const r = jointWatermark({ cutOff, stamps, reads: [read('ledger', '11'), ...reads.slice(1)] });
    expect(r.services[0]).toMatchObject({ ok: false, reason: 'position_differs', stamp: '10', position: '11' });
  });
  it('refuses a write after the cut-off and takes the newest stamp per service', () => {
    const late = [read('ledger', '12', '2026-10-20T12:00:00.001Z'), ...reads.slice(1)];
    const r = jointWatermark({
      cutOff,
      stamps: [{ service: 'ledger', watermark: '10' }, ...stamps.slice(1), { service: 'ledger', watermark: '12' }],
      reads: late,
    });
    expect(r.services[0]?.reason).toBe('written_after_cutoff');
  });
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
});

describe('jointWatermarkAsOf', () => {
  const asOf = (r: RestoreWatermarkRead, at: string | null = cutOff): RestoreWatermarkRead => ({
    ...r,
    ...(at === null ? {} : { asOf: at }),
  });
  const asOfReads = reads.map((r) => asOf(r));

  it('a live read, or one as of another instant, says nothing about the cut-off', () => {
    const live = jointWatermarkAsOf({ cutOff, stamps, reads: [asOf(reads[0]!, null), ...asOfReads.slice(1)] });
    expect(live.services[0]).toMatchObject({ service: 'ledger', ok: false, reason: 'read_not_as_of' });
    const other = jointWatermarkAsOf({ cutOff, stamps, reads: [asOf(reads[0]!, '2026-10-20T12:00:01.000Z'), ...asOfReads.slice(1)] });
    expect(other.agree).toBe(false);
    expect(other.services[0]?.reason).toBe('read_not_as_of');
  });
  it('names a differing position, a missing stamp, a missing read and a bad cut-off', () => {
    const differs = jointWatermarkAsOf({ cutOff, stamps, reads: [asOf(read('ledger', '11')), ...asOfReads.slice(1)] });
    expect(differs.services[0]).toMatchObject({ reason: 'position_differs', stamp: '10', position: '11' });
    expect(jointWatermarkAsOf({ cutOff, stamps: stamps.slice(1), reads: asOfReads }).services[0]?.reason).toBe('stamp_missing');
    expect(jointWatermarkAsOf({ cutOff, stamps, reads: asOfReads.slice(1) }).services[0]?.reason).toBe('read_missing');
    expect(jointWatermarkAsOf({ cutOff: 'soon', stamps, reads: asOfReads }).services[0]?.reason).toBe('cutoff_invalid');
    expect(jointWatermarkAsOf({ cutOff: '2026-10-20', stamps, reads: asOfReads }).services[0]?.reason).toBe('cutoff_invalid');
  });
});

describe('nextRestoreStep', () => {
  it('refuses a record that skipped a step', () => {
    expect(nextRestoreStep(['validate'])).toBeNull();
  });
});
