import { describe, expect, it } from 'vitest';
import { parseOp } from './protocol.js';

describe('mux protocol — parseOp', () => {
  it('marks an unknown op type as ignored, not refused (J-developer-09 #3)', () => {
    expect(parseOp(JSON.stringify({ op: 'dance', channels: [{}] }))).toEqual({ ok: 'ignored' });
    expect(parseOp(JSON.stringify({ op: 'dance', id: 'x' }))).toEqual({ ok: 'ignored' });
    expect(parseOp(JSON.stringify({ op: '' }))).toMatchObject({ ok: false, code: 'bad_request' });
  });
});
