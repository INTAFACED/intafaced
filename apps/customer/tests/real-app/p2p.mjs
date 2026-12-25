import { generateKeyPairSync, randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, actedAs } from './stack.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { heldPasskey } from './held-passkey.mjs';

/** Identity's step-up for `request` (scope, purpose, target, fields), answered with `passkey`: the single-use approval id. */
export async function confirmStepUp(session, passkey, request) {
  const begun = await session.post('/api/identity/trpc/stepUp.begin', request);
  const challenge = begun.body?.result?.data?.webauthn?.challenge;
  if (begun.status !== 200 || !challenge)
    throw new Error(`step-up begin refused: ${begun.status} ${JSON.stringify(begun.body).slice(0, 300)}`);
  const done = await session.post('/api/identity/trpc/stepUp.complete', {
    challengeId: begun.body.result.data.challengeId,
    webauthn: await passkey.assertion(challenge),
  });
  const approval = done.body?.result?.data?.stepUpApprovalId;
  if (done.status !== 200 || !approval)
    throw new Error(`step-up complete refused: ${done.status} ${JSON.stringify(done.body).slice(0, 300)}`);
  return approval;
}

let webauthnHelpers;
async function webauthn() {
  const load = (rel) => import(pathToFileURL(path.join(ROOT, 'services/svc-identity/dist/auth', rel)).href);
  webauthnHelpers ??= Promise.all([load('webauthn.js'), load('cbor.js')]).then(([w, c]) => ({ ...w, encodeCbor: c.encodeCbor }));
  return webauthnHelpers;
}

/**
 * A TEST passkey saved on `session`'s account through identity's own doors, standing in for a device: a P-256 key
 * held here, attestation "none", for the stack's relying party (localhost) and the customer app's localhost origin. A
 * passkey, unlike an authenticator app, leaves password sign-in as it was. A first passkey ends the
 * account's other sessions: sign in again for them.
 */
export async function testPasskey(session) {
  const w = await webauthn();
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credId = randomBytes(16);
  const rpID = new URL(PASSKEY_ORIGIN).hostname;
  const options = await session.post('/api/identity/trpc/webauthn.registerOptions', {});
  const challenge = options.body?.result?.data?.challenge;
  if (options.status !== 200 || !challenge)
    throw new Error(`passkey options refused: ${options.status} ${JSON.stringify(options.body).slice(0, 300)}`);
  const clientDataJSON = w.buildClientDataJSON({ type: 'webauthn.create', challenge, origin: PASSKEY_ORIGIN });
  const authData = w.buildAuthenticatorData({
    rpID,
    counter: 0,
    credential: { id: credId, publicKeyCose: w.coseKeyFromJwk(publicKey.export({ format: 'jwk' })) },
  });
  const attestationObject = Buffer.from(
    w.encodeCbor(
      new Map([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', new Uint8Array(authData)],
      ]),
    ),
  );
  const saved = await session.post('/api/identity/trpc/webauthn.registerVerify', {
    id: w.b64urlEncode(credId),
    rawId: w.b64urlEncode(credId),
    type: 'public-key',
    response: {
      clientDataJSON: w.b64urlEncode(clientDataJSON),
      attestationObject: w.b64urlEncode(attestationObject),
      transports: ['internal'],
    },
  });
  if (saved.status !== 200) throw new Error(`passkey save refused: ${saved.status} ${JSON.stringify(saved.body).slice(0, 300)}`);
  return heldPasskey(
    w,
    {
      credentialId: w.b64urlEncode(credId),
      privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      signCount: 0,
    },
    { origin: PASSKEY_ORIGIN },
  );
}

/**
 * The same TEST passkey from what `testPasskey(…).saved()` returned, so a later step (or the browser's virtual
 * authenticator, `browserHoldsPasskey`) answers with the key the account already has. With `keep`, every answer hands
 * the new counter to it as it is signed (held-passkey.mjs), so the journey's state never falls behind the account's.
 */
export async function restorePasskey(saved, { keep = null } = {}) {
  return heldPasskey(await webauthn(), saved, { origin: PASSKEY_ORIGIN, keep });
}

/**
 * A TEST account registered without the sign-up code, so its email address is not confirmed (the browser sign-up
 * confirms it with the code). Sign it in and verify it like any other.
 */
export async function unconfirmedAccount(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}`;
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
  const res = await fetch(`${EDGE}/api/identity/trpc/auth.register`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, handle: who.handle, email: who.email, password: who.password, region: 'DE' }),
  });
  if (res.status !== 200) throw new Error(`register ${who.email} refused: ${res.status} ${(await res.text()).slice(0, 300)}`);
  actedAs(who);
  return who;
}
