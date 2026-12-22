import { test } from '@playwright/test';

test('measure: how the desk arrives', async () => {
  test.setTimeout(420_000);
  const { countSteps, timeVariants, finish } = await import('../testing/desk-arrival.measure.mjs');
  await countSteps([1440, 900]);
  await timeVariants([1440, 900], 9);
  await finish();
});
