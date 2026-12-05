// PLANTED for intafaced#13658 (project-state#4083 item 2), never merged: a launch-desk file (its id is J-cex-spot-01,
// Order 1, custody off) that reads Academy, a frozen service outside the launch profile. On the whole stack it passes;
// on a launch-desk shard (LOCAL_STACK_PROFILE=launch-journeys) Edge answers Academy as not connected here, so it fails.
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN } from './stack.mjs';

test('J-cex-spot-01 planted: a launch-desk journey reads Academy, a frozen service', async () => {
  const res = await fetch(`${EDGE}/api/academy/trpc/publicHub`, { headers: { origin: ORIGIN } });
  const text = await res.text();
  expect(res.status, text.slice(0, 300)).toBe(200);
});
