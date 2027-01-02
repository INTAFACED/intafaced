// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { services, session } from '../outage.testkit';

const ends: (() => void)[] = [];
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: Date.parse('2027-01-01T06:00:00Z') });
});
afterEach(() => {
  for (const end of ends.splice(0)) end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function open(before: (ours: ReturnType<typeof services>) => void) {
  const ours = services();
  before(ours);
  ours.begin(false);
  const { pageSession } = await import('../../../features/session/page-session');
  const { keptHere } = await import('../../../shared/kept-here');
  keptHere.set('venue-reads-through-us', '1');
  const { overTime, piecesIn, piecesNow } = await import('./over-time');
  const { orders } = await import('../account');
  pageSession.commit(session());
  for (const one of [overTime, orders]) ends.push(one.watch(() => undefined));
  await vi.advanceTimersByTimeAsync(40_000);
  return { ours, overTime, piecesIn, piecesNow, orders, pageSession };
}

// Catches: an order the exchange works off told as "none" because its list didn't come, and the last person's order under the next one's name.
it('says what runs, never none where it can’t be read, and nothing of whoever left', async () => {
  const { ours, overTime, pageSession } = await open((ours) => (ours.now.practice = false));
  expect(overTime.read()).toMatchObject({ is: 'known', value: [{ id: '7', side: 'buy', size: '1', filled: '0.4', closesOnly: false }] });

  ours.now.overTime = '0.6';
  await vi.advanceTimersByTimeAsync(20_000);
  expect(overTime.read()).toMatchObject({ is: 'known', value: [{ filled: '0.6' }] });

  pageSession.commit({ ...session(), userId: '22222222-2222-4222-8222-222222222222' });
  ours.goes('door', ['trade']);
  expect(overTime.read()).not.toHaveProperty('value');
  await vi.advanceTimersByTimeAsync(40_000);
  expect(overTime.read()).not.toHaveProperty('value');
}, 120_000);
it('is unknown from the start where the exchange doesn’t answer, and asks nothing of the practice exchange', async () => {
  const away = await open((ours) => {
    ours.now.practice = false;
    ours.now.overTime = 'no amount';
  });
  expect(away.orders.read()).toMatchObject({ is: 'known' });
  expect(away.overTime.read()).toMatchObject({ is: 'unknown' });
  expect(await away.piecesNow()).toBeNull();
  expect(away.piecesIn({ is: 'old', value: [], at: 0 }), 'none, from before it failed').toBeNull();
  for (const end of ends.splice(0)) end();
  vi.resetModules();
  const practice = await open(() => undefined);
  expect(practice.overTime.read()).toMatchObject({ is: 'known', value: [] });
  expect(await practice.piecesNow()).toEqual([]);
}, 120_000);

// Catches: the last piece has filled but the exchange still lists the order as active.
it('drops a fully filled schedule from every open list', async () => {
  const { overTime } = await open((ours) => {
    ours.now.practice = false;
    ours.now.overTime = '1';
  });
  expect(overTime.read()).toMatchObject({ is: 'known', value: [] });
}, 120_000);
