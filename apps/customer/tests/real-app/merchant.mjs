import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from './journey.mjs';
import { answerAfterNavigation } from './navigation.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, pause } from './stack.mjs';
import { untilBalanceRead } from './pay-read-retry.mjs';
import { nextCode } from './identity-factors.mjs';

/**
 * The sign-in form, with the authenticator's next code once the person has one. The form is used only once the page's
 * own session check (`auth.refresh`) has answered: a sign-in sent while that answer lands is discarded by the form as
 * "sign-in context changed", which a person typing never meets but a script filling in 200 ms does.
 */
export async function signInWithCode(page, who, destination) {
  await answerAfterNavigation(
    page,
    (r) => r.url().includes('auth.refresh'),
    () => page.goto(`/login?redirect=${encodeURIComponent(destination)}`),
    {
      timeout: 10_000,
    },
  ).catch(() => null);
  await expect(page.getByRole('button', { name: /^sign in$/i })).toBeEnabled();
  if (who.secret) {
    const { code, step } = await nextCode(who.totp, who.secret, who.step);
    who.step = step;
    await page.fill('input[name=totp]', code);
  }
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  const login = page.waitForResponse((r) => r.url().includes('auth.login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  const sent = await (await login).json().catch(() => null);
  who.userId = (Array.isArray(sent) ? sent[0] : sent)?.result?.data?.userId ?? who.userId;
  await expect(page).toHaveURL(new RegExp(`${destination.replace(/[/.]/g, '\\$&')}$`));
}

/** How long the founders may take to put a business on its TEST tier (merchantTier). */
const MERCHANT_TIER_BUDGET_MS = 300_000;

/**
 * Runs a founders' TEST script (`tooling/scripts/<script>`) and returns the JSON on its last stdout line. Asynchronous, so
 * the worker keeps answering Playwright while the founders sign in, which can wait out TOTP steps.
 */
export async function foundersScript(script, args) {
  // The founders' sign-in can wait out TOTP steps: the test calling this gets that time on top of its own limit, so a slow
  // sign-in ends with the script's own error (its refusal, or this bound), never as the test's timeout (review of #7066).
  const info = test.info();
  if (info.timeout > 0) info.setTimeout(info.timeout + MERCHANT_TIER_BUDGET_MS);
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, 'tooling/scripts', script), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: MERCHANT_TIER_BUDGET_MS,
  });
  return JSON.parse(stdout.trim().split('\n').pop());
}

/** Puts a business on its TEST tier through the two founders (`local-test-merchant-pricing.mjs`); returns what they read back. */
const merchantTier = (merchantId, kind = 'open') => foundersScript('local-test-merchant-pricing.mjs', [merchantId, '--tier', kind]);

/**
 * The stack's TEST founder pair approves the business's verification (svc-pay's KYB decision door). Asynchronous, as
 * `foundersScript` is: the founders' sign-ins can wait out TOTP steps (about a minute), and a worker blocked that long
 * never sees Edge close its idle kept-alive sockets, so its next call through Edge is written to a closed one and fails
 * before any answer ("other side closed", #7461). With the worker free, the socket is dropped and a fresh one opened.
 */
export async function approveKyb(merchantId) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(ROOT, 'tooling/scripts/local-test-world.mjs'), 'approve-kyb', merchantId],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
    },
  );
  const decided = JSON.parse(stdout.trim().split('\n').pop());
  expect(decided.kybStatus).toBe('approved');
  return decided;
}

/** A stable uuid for a journey key, so a retried create names the same thing (idempotency keys are business keys). */
export function uuidOf(seed) {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * A person's own pay API through Edge, signed in with a session of its own and its authenticator's next code. `kept`
 * is told the code's time step, so the next sign-in waits for a fresh code.
 */
export async function payApiOf(who, kept) {
  const totp = (await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'))).totp;
  const next = await nextCode(totp, who.secret, who.step);
  kept(next.step);
  // One request, answered as its status, parsed body (null when not JSON) and raw text.
  const once = async (route, body, token) => {
    const res = await fetch(`${EDGE}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin: ORIGIN, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* the body is kept as text for the error */
    }
    return { status: res.status, body: json, text };
  };
  // A read svc-pay refused because its ledger read missed its budget is read again (pay-read-retry.mjs); a write is
  // sent once.
  const request = (route, body, token) =>
    body === undefined ? untilBalanceRead(() => once(route, body, token), { wait: pause }) : once(route, body, token);
  // A refusal keeps its status and whole body, so a step can read the service's code past the message.
  const send = async (route, body, token) => {
    const { status, body: json, text } = await request(route, body, token);
    if (status < 200 || status >= 300 || !json?.result)
      throw Object.assign(new Error(`${route} refused: ${status} ${text.slice(0, 400)}`), { status, body: text });
    return json.result.data;
  };
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password, totpCode: next.code }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in refused: ${JSON.stringify(login).slice(0, 300)}`);
  return {
    mutate: (procedure, input) => send(`/api/pay/trpc/${procedure}`, input, token),
    query: (procedure, input) =>
      send(
        `/api/pay/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`,
        undefined,
        token,
      ),
  };
}

/**
 * A TEST card payment on the stack's sandbox card rail (`tok_ok`, or `token`: `tok_funds_held` is captured with its funds
 * held by the acquirer until a `card-funds` report), paid: authorised and captured. `key` names it, so a
 * retried step finds the payment its first attempt made, wherever that attempt left it.
 */
export async function paidCardPayment(api, merchantId, { key, amount, assetId = 'USDT', token = 'tok_ok' }) {
  const created = await api.mutate('payment.create', {
    requestId: uuidOf(key),
    merchantId,
    amount,
    assetId,
    method: 'card',
    railAdapter: 'card-sandbox',
    metadata: { reference: key },
    instrument: { kind: 'card', token },
  });
  if (!['created', 'authorized'].includes(created.status)) return created;
  const authorized = created.status === 'created' ? await api.mutate('payment.authorize', { paymentId: created.id }) : created;
  if (authorized.status === 'captured') return authorized;
  // A declined or failed authorisation is returned as it is: capture is only asked of an authorised payment.
  if (authorized.status !== 'authorized') return authorized;
  return api.mutate('payment.capture', { paymentId: created.id });
}

/**
 * An approved TEST business of `who`, who has an authenticator (opening a business needs a second factor), made through
 * svc-pay's own doors: the app has no screen for it. It opens with the stack's TEST starter fee. The stack enforces
 * merchant controls (PAY_MERCHANT_CONTROLS=required), so the founders put it on its TEST tier before any payment. Then
 * the owner sends a TEST verification reference and the founder pair approves it. The owner signs in again after, for
 * the new grant. Returns the merchant's id.
 */
export async function approvedBusiness(who, legalName = 'TEST Merchant Ltd') {
  const pay = await payApiOf(who, (step) => {
    who.step = step;
  });
  const { starterFee } = await pay.query('merchant.starterFee');
  const { id } = await pay.mutate('merchant.create', {
    mode: 'gateway',
    pricing: { feeBps: starterFee.bps },
    settlementPrefs: { businessDetails: { legalName, country: 'DE', businessType: 'online shop', contactEmail: who.email } },
    legalName,
  });
  expect((await merchantTier(id)).onTier, `the founders put ${id} on its TEST tier`).toBe(true);
  const sent = await pay.mutate('merchant.submitKyb', { merchantId: id, kybRef: `TEST-kyb-${who.handle}` });
  expect(sent.kybStatus).toBe('pending');
  await approveKyb(id);
  return id;
}
