// World: stack
import { test, expect } from './journey.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';
import { EDGE } from './stack.mjs';

// The staff console on a server, where no key for these switches lies: two founders stop a module and let it go on again, each with the sign-in
// they just made. `lab`, because nothing else in these walks needs it.
const MODULE = 'lab';

const answers = async () => {
  const res = await fetch(`${EDGE}/api/${MODULE}/trpc/none`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  return (await res.json().catch(() => null))?.code ?? null;
};
const controls = async (page) => {
  await page.goto(`${ADMIN}/`, { waitUntil: 'load' });
  await page.getByLabel('Inspect module', { exact: true }).selectOption(MODULE);
  const desk = page.getByRole('region', { name: `Controls for ${MODULE}` });
  await expect(desk.getByTestId('kill-badge')).toHaveAttribute('data-state', /stopped|running/, { timeout: 30_000 });
  return desk;
};

async function change(a, b, off, why) {
  const phrase = `${off ? 'KILL' : 'RE-ENABLE'} ${MODULE}`;
  const mine = await controls(a);
  await expect(mine.getByTestId('control-blocked')).toHaveCount(0);
  await mine.getByLabel(/^Why/).fill(why);
  await mine.getByLabel(/to confirm$/).fill(phrase);
  await mine.getByRole('button', { name: /^Ask a second founder to approve/ }).click();
  await expect(mine.getByTestId('packet-made')).toBeVisible({ timeout: 30_000 });
  const packet = (await mine.getByLabel('Request packet').inputValue()).trim();

  // Whoever asked can't run it alone.
  const run = mine.getByRole('button', { name: 'Run the approved request' });
  await mine.getByLabel(/to approve or run it$/).fill(phrase);
  await run.click();
  await expect(mine.getByTestId('step-reply')).toContainText('Nothing was changed.', { timeout: 30_000 });

  const theirs = await controls(b);
  await theirs.getByLabel('Request packet').fill(packet);
  await theirs.getByLabel(/to approve or run it$/).fill(phrase);
  await theirs.getByRole('button', { name: 'Approve this request' }).click();
  await expect(theirs.getByTestId('step-reply')).toContainText('Approved.', { timeout: 30_000 });

  await run.click();
  await expect(mine.getByTestId('kill-badge')).toHaveAttribute('data-state', off ? 'stopped' : 'running', { timeout: 30_000 });
  await expect(mine.getByTestId('kill-badge')).toContainText(why);
}

// Catches: a console that can't press the switches where nobody put a key for them, and one founder who stops a part of the app alone.
test('two founders stop a module and let it go on again, with nothing but their own sign-in', async ({ browser }) => {
  test.setTimeout(240_000);
  const [a, b] = await Promise.all([1, 2].map(async () => (await browser.newContext()).newPage()));
  await founderSignIn(a, 'a', { fresh: true });
  await founderSignIn(b, 'b', { fresh: true });
  expect(await answers()).not.toBe('edge.module_killed');
  try {
    await change(a, b, true, 'LOCAL TEST: two founders stop it');
    expect(await answers()).toBe('edge.module_killed');
  } finally {
    if ((await answers()) === 'edge.module_killed') await change(a, b, false, 'LOCAL TEST: it goes on again');
  }
  expect(await answers()).not.toBe('edge.module_killed');
});
