// World: none
import { expect, test } from './journey.mjs';
import { randomUUID } from 'node:crypto';
import { ADMIN, founderSignIn } from './admin.mjs';
import { OWN_AGENT, createOwnAgent } from './agents.mjs';
import { body200 } from './answers.mjs';
import { signIn, verify } from './desk.mjs';
import { DEVICE_KEY, EDGE, LEDGER, ORIGIN, api, signUpInBrowser, staffRestoreCurrent } from './stack.mjs';

// J-ops-console-04 step #1: a founder freezes one TEST customer's account with a reason on the console's Account controls.
// Identity records the freeze against the version the console read, and refuses a page that read an older one; the history shows the founder and the reason; the
// ledger's platform-wide posting freeze is a different control and stays off. The customer starts with one stored agent
// permission (their own agent, allowed their own data) and one scheduled agent order (a repeating schedule of that
// agent), both kept by svc-agents: the freeze revokes the permission and cancels the schedule. A frozen customer cannot
// sign in, so both are read on the customer's own routes once two founders lift the freeze, which restores neither. The
// console says the customer's wallet and venue funds stay theirs.

/** What the console says about the customer's own funds on an identity freeze, word for word. */
const FUNDS = "The customer's own wallet and venue funds stay theirs: a freeze never moves them, and only their wallet controls them.";

test("J-ops-console-04 #1 freezes an account with a reason: identity records it with its version check; every agent permission stored for the customer is revoked and their scheduled agent orders stop; the history shows actor and reason; posting is untouched; the screen says the customer's wallet and venue funds stay theirs", async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const tag = randomUUID().slice(0, 8);
  const who = { handle: `ops04${tag}`, email: `ops04-${tag}@local-test.invalid`, password: `Ops04-${tag}-Test!pass` };

  const customer = await (await browser.newContext({ baseURL: ORIGIN })).newPage();
  await signUpInBrowser(customer, who);
  await verify(customer, who);
  await signIn(customer, who);
  // The one stored agent permission: the customer's own agent, allowed their own data; and one scheduled agent order of it.
  await createOwnAgent(customer);
  const client = await api(who);
  const own = body200(await client.get(`/api/agents/trpc/own.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`));
  const agentId = own.result.data.find((row) => row.name === OWN_AGENT).id;
  body200(await client.post('/api/agents/trpc/own.consents.grant', { id: agentId, dataClass: 'own_data' }));
  body200(
    await client.post('/api/agents/trpc/own.schedules.create', {
      id: agentId,
      createKey: `ops04:${tag}:schedule`,
      repeat: 'repeat',
      intervalMinutes: '60',
      perRunCap: '0.1',
      ask: 'TEST summarise my own activity',
    }),
  );
  /** The customer's agent permissions and schedules as svc-agents answers the customer's own sign-in. */
  const held = async (session) => ({
    consents: body200(
      await session.get(`/api/agents/trpc/own.consents.list?input=${encodeURIComponent(JSON.stringify({ id: agentId }))}`),
    ).result.data.map((c) => ({ dataClass: c.dataClass, state: c.state })),
    schedules: body200(
      await session.get(`/api/agents/trpc/own.schedules.list?input=${encodeURIComponent(JSON.stringify({ id: agentId }))}`),
    ).result.data.schedules.map((x) => ({ state: x.state, nextDueAt: x.nextDueAt === null ? null : 'set' })),
  });
  expect(await held(client)).toEqual({
    consents: [{ dataClass: 'own_data', state: 'granted' }],
    schedules: [{ state: 'active', nextDueAt: 'set' }],
  });
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  }).then((r) => r.json());
  const userId = login?.result?.data?.userId;
  if (!userId) throw new Error(`the new TEST customer could not sign in: ${JSON.stringify(login).slice(0, 300)}`);
  expect((await fetch(`${LEDGER}/ready`)).status, 'posting is open before the freeze').toBe(200);

  /** A console page that has inspected the customer's identity account, holding the version it read. */
  async function inspect(page, state) {
    await page.goto(`${ADMIN}/accounts`, { waitUntil: 'load' });
    await page.getByLabel('Account area').selectOption('identity');
    await page.getByLabel('Platform user ID').fill(userId);
    await page.getByRole('button', { name: 'Inspect account' }).click();
    await expect(page.getByRole('heading', { name: state })).toBeVisible({ timeout: 60_000 });
  }
  async function inspected() {
    const page = await (await browser.newContext()).newPage();
    const founder = await founderSignIn(page, 'a');
    await inspect(page, 'Access permitted');
    return { page, founder };
  }
  const { page, founder } = await inspected();
  await expect(page.getByText('No recorded control attempts.')).toBeVisible();
  // A second page reads the same version now and acts only after the freeze below has changed it.
  const { page: stale } = await inspected();

  const reason = `LOCAL TEST J-ops-console-04 freeze ${tag}`;
  await page.getByRole('textbox', { name: 'Reason', exact: true }).fill(reason);
  await page.getByLabel(/I reviewed this account/).check();
  const frozenAt = Date.now();
  await page.getByRole('button', { name: 'Restrict access' }).click();
  await expect(page.getByRole('status')).toContainText('Account restricted.');
  await expect(page.getByRole('heading', { name: 'Restricted' })).toBeVisible();
  await expect(page.getByText(FUNDS, { exact: true })).toBeVisible();

  // The version check: the stale page sends the version it read, and identity refuses it because the account changed since.
  const staleReason = `LOCAL TEST stale restrict ${tag}`;
  await stale.getByRole('textbox', { name: 'Reason', exact: true }).fill(staleReason);
  await stale.getByLabel(/I reviewed this account/).check();
  await stale.getByRole('button', { name: 'Restrict access' }).click();
  await expect(stale.getByRole('alert').filter({ hasText: 'The account changed since inspection. Review the current state.' })).toHaveCount(
    1,
  );
  // The stale page then reads the account again and shows it restricted, by the first request.
  await expect(stale.getByRole('heading', { name: 'Restricted' })).toBeVisible();

  // The history is identity's own record of the attempt: who did it, what, and why.
  const row = page.locator('table tbody tr').filter({ hasText: reason });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('restrict');
  await expect(row).toContainText('changed');
  await expect(row).toContainText(founder.userId.slice(0, 8));
  // The stale attempt changed nothing: the account is restricted once, by the first founder's request.
  await inspect(page, 'Restricted');
  await expect(page.locator('table tbody tr').filter({ hasText: reason })).toHaveCount(1);
  await expect(
    page
      .locator('table tbody tr')
      .filter({ hasText: staleReason })
      .filter({ hasText: /\bchanged\b/ }),
  ).toHaveCount(0);

  // The freeze is identity's: the customer's sessions are revoked and sign-in refuses, while the ledger keeps posting.
  const again = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  });
  expect(again.status, 'a frozen account cannot sign in').not.toBe(200);
  expect((await fetch(`${LEDGER}/ready`)).status, 'the posting freeze is untouched').toBe(200);

  // The screen the founder is on: the account restricted, and the customer's own funds named as theirs.
  await inspect(page, 'Restricted');
  await expect(page.getByText(FUNDS, { exact: true })).toBeVisible();
  await stepPicture(page);

  // Every agent permission stored for the customer is revoked and their scheduled agent order stopped by the freeze: two
  // founders lift it, which restores neither, and the customer's own sign-in reads both from svc-agents, polled until
  // identity's announcement has landed. svc-agents revokes the consent and cancels the schedule in one transaction, and
  // the consent's own revoke time falls after the freeze and before the lift, so the freeze did it, not the lift.
  const liftAt = Date.now();
  await staffRestoreCurrent(userId, `LOCAL TEST J-ops-console-04 lift ${tag}`);
  const after = await api(who);
  await expect
    .poll(() => held(after), { timeout: 30_000, message: 'the freeze left an agent permission or a scheduled agent order live' })
    .toEqual({ consents: [{ dataClass: 'own_data', state: 'withdrawn' }], schedules: [{ state: 'cancelled', nextDueAt: null }] });
  const [revoked] = body200(
    await after.get(`/api/agents/trpc/own.consents.list?input=${encodeURIComponent(JSON.stringify({ id: agentId }))}`),
  ).result.data;
  const revokedAt = Date.parse(revoked.revokedAt);
  expect(revokedAt, 'the consent was revoked after the freeze').toBeGreaterThanOrEqual(frozenAt - 1_000);
  expect(revokedAt, 'the consent was revoked while the account was frozen, before the lift').toBeLessThan(liftAt);
});
