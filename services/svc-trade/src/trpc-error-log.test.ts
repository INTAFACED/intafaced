import { TRPCError } from '@trpc/server';
import { describe, expect, it, vi } from 'vitest';
import { logTrpcServerFault } from './trpc-error-log.js';

describe('logTrpcServerFault', () => {
  it('never logs the whole error object: only name, message, code and stack', () => {
    const log = { error: vi.fn() };
    const cause = Object.assign(new Error('insert failed'), {
      code: '23505',
      detail: 'Key (user_id)=(secret-user) already exists.',
      where: 'row values',
      query: 'INSERT ...',
    });
    logTrpcServerFault(log, {
      path: 'x.y',
      type: 'mutation',
      error: new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed', cause }),
    });
    const err = (log.error.mock.calls[0] as [Record<string, any>])[0].err;
    expect(Object.keys(err).sort()).toEqual(['code', 'message', 'name', 'stack']);
    expect(err.code).toBe('23505');
    expect(JSON.stringify(err)).not.toContain('secret-user');
  });
});
