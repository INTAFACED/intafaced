import { expect, it } from 'vitest';
import { Share, countHere, type Count } from './share.js';

it('never gives out more than its size in any minute, says when there is room again, and gives back what an answer did not cost', async () => {
  let now = 1_000_000;
  const share = new Share(
    200,
    countHere(() => now),
    () => now,
  );
  const first = await share.take(120);
  expect([(await share.take(60)).ok, (await share.take(21)).ok]).toEqual([true, false]);
  expect(await share.take(100)).toEqual({ ok: false, retryInMs: 61_000 });
  if (first.ok) first.booked.weight = 20;
  expect((await share.take(100)).ok).toBe(true);
  now += 60_999;
  expect((await share.take(100)).ok).toBe(false);
  now += 1;
  expect((await share.take(200)).ok).toBe(true);
});

it('points that took too long to be written down are not used any more', async () => {
  let now = 0;
  const slow: Count = { take: async () => ((now += 4_001), { id: '1' }), answered: async () => undefined };
  expect(await new Share(200, slow, () => now).take(1)).toEqual({ ok: false, retryInMs: 1_000 });
});
