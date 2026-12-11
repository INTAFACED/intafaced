import { describe, expect, it } from 'vitest';
import { guestRefusalWords } from './support-guest';

describe('the guest path says what failed (#13184)', () => {
  it('a read that failed on a server error says load, offers Try again and never shows the transport code', () => {
    const words = guestRefusalWords({ ok: false, reason: 'error', code: 'INTERNAL_SERVER_ERROR', message: 'TEST boom' }, 'readFailed');
    expect(words).toEqual({ kind: 'failed', key: 'readFailed', code: null, retry: true });
  });

  it('a read the gateway calls uncertain (a 500 on its POST) is still only a failed read, with Try again', () => {
    const words = guestRefusalWords({ ok: false, reason: 'uncertain', code: 'INTERNAL_SERVER_ERROR', message: 'TEST boom' }, 'readFailed');
    expect(words).toEqual({ kind: 'failed', key: 'readFailed', code: null, retry: true });
  });

  it('an unreachable service is the same failure, with Try again', () => {
    const words = guestRefusalWords({ ok: false, reason: 'unreachable', message: 'TEST offline' }, 'readFailed');
    expect(words).toEqual({ kind: 'failed', key: 'readFailed', code: null, retry: true });
  });

  it('a failure the service named keeps its dotted code', () => {
    const words = guestRefusalWords(
      { ok: false, reason: 'error', code: 'support.guest_thread_unknown', message: 'support.guest_thread_unknown' },
      'openFailed',
    );
    expect(words).toMatchObject({ kind: 'failed', key: 'openFailed', code: 'support.guest_thread_unknown' });
  });

  it('a send still says send, and a named refusal keeps its own sentence', () => {
    expect(guestRefusalWords({ ok: false, reason: 'error', code: 'INTERNAL_SERVER_ERROR', message: 'x' })).toMatchObject({ key: 'failed' });
    expect(guestRefusalWords({ ok: false, reason: 'error', message: 'support.guest_rate_limited' }, 'readFailed')).toEqual({
      kind: 'sentence',
      code: 'support.guest_rate_limited',
      key: 'rateLimited',
    });
  });
});
