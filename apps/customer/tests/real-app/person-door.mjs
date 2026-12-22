import path from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { expect } from './journey.mjs';
import { ROOT, api, signOutBrowser } from './stack.mjs';
import { signIn } from './desk.mjs';
import { nextCode } from './identity-factors.mjs';
import { answerAfterNavigation } from './navigation.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { STACK_PORTS } from '../../../../tooling/scripts/local-test-facts.mjs';

export const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** An API session is good for 15 minutes; an older one than this is not handed on. */
const HANDED_ON_MS = 5 * 60_000;

/**
 * One TEST person a journey file acts as, step after step: their account and wallet key are in the file's `run` state
 * (`who`, `walletKey`), and once they add an authenticator (`secret`, `step`) every sign-in and every API session takes a
 * fresh code. Codes come one per 30 seconds, so from then on a step takes up the sign-in the step before it left, as after
 * a reload, and signs in again only when the app asks (J-derivatives-25 spent 10 of its 15 minutes waiting for codes, run
 * 51017134316). Without an authenticator each step signs in afresh.
 */
export function personDoor(J, run, test) {
  function state() {
    const s = run.read();
    if (!s.who || !s.walletKey) throw new Error(`${J} #1 made no account and wallet, so this step has no one to act as`);
    return { ...s, owner: privateKeyToAccount(s.walletKey).address.toLowerCase() };
  }

  async function codeFor() {
    const s = run.read();
    if (!s.secret) return undefined;
    const { code, step } = await nextCode(totp, s.secret, s.step);
    run.write({ step });
    return code;
  }

  let here = null; // this step's sign-in: { context, email }
  let left = null; // the last step's: { email, cookies }
  async function takesUp(page, who) {
    const context = page.context();
    if (here?.context === context && here.email === who.email) return true;
    if (left?.email !== who.email) return false;
    await context.addCookies(left.cookies);
    left = null;
    const refresh = (r) => r.url().includes('auth.refresh');
    const answer = await answerAfterNavigation(page, refresh, () => page.goto('/home'), { timeout: 10_000 }).catch(() => null);
    if (answer?.ok()) return true;
    await signOutBrowser(context);
    return false;
  }

  async function signInNow(page, who) {
    if (!run.read().secret) await signIn(page, who);
    else if (!(await takesUp(page, who))) await signInWithCode(page, who);
    here = { context: page.context(), email: who.email };
  }

  async function signInWithCode(page, who) {
    const totpCode = await codeFor();
    await page.goto('/login');
    await page.fill('input[name=totp]', totpCode);
    await page.fill('input[name=identifier]', who.email);
    await page.fill('input[name=password]', who.password);
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  }

  let session;
  let since = 0;
  test.beforeEach(() => {
    here = null;
    if (!run.read().secret || Date.now() - since > HANDED_ON_MS) session = undefined;
  });
  test.afterEach(async ({ context }) => {
    left = here?.context === context && run.read().secret ? { email: here.email, cookies: await context.cookies() } : null;
  });
  const door = () =>
    (session ??= (async () => {
      since = Date.now();
      const totpCode = await codeFor();
      return api(state().who, totpCode ? { totpCode } : {});
    })());

  async function bankGet(procedure, input) {
    const q = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await (await door()).get(`/api/bank/trpc/${procedure}${q}`);
    expect(res.status, `${procedure}: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
    return res.body.result.data;
  }
  async function bankPost(procedure, input) {
    const res = await (await door()).post(`/api/bank/trpc/${procedure}`, input);
    expect(res.status, `${procedure}: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
    return res.body.result.data;
  }

  /** A venue action signed by the person's own key through our venue door; the venue's answer must be a definite yes. */
  async function signAndSend(intent, actionKey) {
    const { owner, walletKey } = state();
    const d = await door();
    const prep = await d.post('/api/v1/venue/prepare', {
      venueId: (await venueInfo()).id,
      owner,
      signer: { role: 'owner', address: owner },
      intent,
      actionKey,
    });
    expect(prep.status, JSON.stringify(prep.body).slice(0, 300)).toBe(200);
    const t = prep.body.prepared.typedData;
    const signature = await privateKeyToAccount(walletKey).signTypedData({
      domain: t.domain,
      types: t.types,
      primaryType: t.primaryType,
      message: t.message,
    });
    const sent = await d.post('/api/v1/venue/submit', {
      actionKey: prep.body.actionKey,
      signature: { digest: prep.body.prepared.digest, signature, signedBy: owner },
    });
    expect(sent.body.outcome, JSON.stringify(sent.body).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
    return sent.body;
  }

  /** The next API call signs in afresh: after the person adds an authenticator, their sessions take a code. */
  const resetSession = () => {
    session = undefined;
  };

  return { state, codeFor, signInNow, door, resetSession, bankGet, bankPost, signAndSend };
}

/** The stack's TEST partner bank's own book, on loopback: read straight from the stand-in, never through our doors. */
const PARTNER_RECORD = `http://127.0.0.1:${STACK_PORTS.bank}/test-partner`;

/** The partner's own figure for the person's main account in `asset`, from its book. */
export async function partnerMainBalance(userId, asset) {
  const rows = (await venueRecord(userId, '/balances', {}, PARTNER_RECORD, null)).value;
  return rows.find((r) => r.asset === asset)?.total ?? '0';
}

/** Every move on the person's record at the TEST partner, as its own book lists it. */
export const partnerBookMoves = async (userId) => (await venueRecord(userId, '/moves', {}, PARTNER_RECORD, null)).value;
