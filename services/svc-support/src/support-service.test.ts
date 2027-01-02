import { describe, expect, it } from 'vitest';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';

// What makes the store say "settle" is held by settle-under-lock.pg.test.ts, against a real request with a money case file.
describe('SupportService cannot settle', () => {
  it('refuses resolved and closed by name when the request is about money', async () => {
    const store = new MemorySupportStore();
    store.setStatus = async () => ({ status: 'refuse', reason: 'settle' });
    const svc = new SupportService(store);
    for (const status of ['resolved', 'closed'] as const) {
      const t = await svc.createTicket({ userId: USER, category: 'account', subject: 'Refund', body: 'Please' });
      await expect(svc.setStatus({ operatorId: OP, ticketId: t.id, status })).rejects.toMatchObject({
        code: 'support.settle.refused',
      });
      expect((await svc.getTicket({ userId: USER, ticketId: t.id })).status).toBe('open');
    }
  });
});
