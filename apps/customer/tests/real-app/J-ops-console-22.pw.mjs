// World: stack
import { expect, test } from './journey.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';

// J-ops-console-22 #5: the jurisdiction setting history. The merchant pages of #1 to #3 wait in git at the tag
// before-purge-2026-12-22 (project-state decision PR #5314). #4 and #6 are deferred to launch prep (owner decision
// 2026-10-27) and have no test.

const J = 'J-ops-console-22';

test(`${J} #5 the jurisdiction setting history lists every change with actor, reason, before and after`, async ({ page }) => {
  await founderSignIn(page, 'a');
  await page.goto(`${ADMIN}/jurisdiction`, { waitUntil: 'load' });
  const history = page.getByRole('table', { name: /setting history/i });
  await expect(history, 'the jurisdiction board has no setting history read yet').toBeVisible({ timeout: 5_000 });
  for (const column of ['Actor', 'Reason', 'Before', 'After'])
    await expect(history.getByRole('columnheader', { name: column })).toBeVisible();
  await expect(history.getByRole('row')).not.toHaveCount(1);
});
