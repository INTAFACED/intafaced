import { describe, expect, it } from 'vitest';
import { fieldsOf, patchFor } from './campaigns-builder';

// intafaced#11923: the builder read its start and end one at a time, so a window typed across the autumn clock change's
// repeated hour read its end on the first pass only and came out ending before it starts.
describe('a campaign window typed across the autumn clock change (#11923)', () => {
  // 01:00–01:59 on 25 October 2026 happens twice in London: 00:00Z–00:59Z (summer time), then 01:00Z–01:59Z (winter time).
  const time = (startsAt: string, endsAt: string) =>
    patchFor('time', { ...fieldsOf(null, null), timeZone: 'Europe/London', startsAt, endsAt }, undefined);

  it('reads an end that only comes after the start on the second pass on the second pass, keeping the 20-minute window', () => {
    expect(time('2026-10-25T01:50', '2026-10-25T01:10')).toMatchObject({
      startsAt: '2026-10-25T00:50:00.000Z',
      endsAt: '2026-10-25T01:10:00.000Z',
    });
  });

  it('reads both ends inside the repeated hour on the first pass when the end already follows the start', () => {
    expect(time('2026-10-25T01:10', '2026-10-25T01:50')).toMatchObject({
      startsAt: '2026-10-25T00:10:00.000Z',
      endsAt: '2026-10-25T00:50:00.000Z',
    });
  });

  it('keeps a blank end blank', () => {
    expect(time('2026-10-25T01:50', '')).toMatchObject({ startsAt: '2026-10-25T00:50:00.000Z', endsAt: null });
  });
});
