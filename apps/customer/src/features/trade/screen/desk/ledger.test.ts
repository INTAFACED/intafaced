import { describe, expect, it } from 'vitest';
import { statementRange } from './ledger';



describe('statementRange', () => {
  const now = new Date('2026-10-20T12:34:56.789Z');



  it('keeps today pickable just after midnight: a range from an earlier day ends at the last settled minute', () => {
    expect(statementRange('2026-11-29', '2026-11-30', new Date('2026-11-30T00:00:05.000Z'))).toEqual({
      ok: true,
      range: {
        from: '2026-11-29T00:00:00.000Z',
        to: '2026-11-29T23:59:00.000Z',
        requestKey: 'statement:2026-11-29:2026-11-29T23:59:00.000Z',
        endsToday: true,
      },
    });
    expect(statementRange('2026-11-29', '2026-11-30', new Date('2026-11-30T00:01:59.999Z'))).toMatchObject({ ok: true });
    expect(statementRange('2026-11-29', '2026-12-01', new Date('2026-11-30T00:00:05.000Z'))).toEqual({ ok: false, why: 'future' });
  });

});

