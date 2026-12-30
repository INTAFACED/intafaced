/**
 * Stands in for the provider of the wallet that opens with a passkey, in tests and walks. It answers as that provider's documentation says it does
 * (docs.turnkey.com: "Sign transaction", "Sign raw payload", "Stamps", "Activities" and "Errors", read on 30 December 2026), and it is as strict:
 *
 * - The stamp has to be a real signature of a passkey it knows, over the SHA-256 of the exact body, and of somebody's own sub-organisation.
 * - `timestampMs` is at most an hour old. The same body again is the same activity: the same answer, and no second signature.
 * - It takes a transaction as the bytes to sign, without 0x, and gives the signed one back in the same way. It sends nothing.
 *
 * It keeps every key in memory and never talks to anybody. `signatures` counts what the real one would send a bill for.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as signWith, verify } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest();
const HOUR_MS = 3_600_000;
const no = (status, message) => ({ status, body: { code: status === 429 ? 8 : 3, message, details: [], turnkeyErrorCode: '' } });

/** `viem` and its `accounts`, handed in, so that whoever uses this brings the one it has. */
export function standInOwnerProvider({ viem, accounts, now = Date.now, origins = null }) {
  const people = new Map();
  const activities = new Map();
  /** `spoil`: changes what comes back. `before`: answers instead of it, or null. For planted faults. */
  const faults = { spoil: null, before: null };
  let signatures = 0;

  function join({ credentialId, publicKey, privateKey = `0x${randomBytes(32).toString('hex')}` }) {
    const organizationId = `${randomBytes(4).toString('hex')}-stand-in`;
    const account = accounts.privateKeyToAccount(privateKey);
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
    people.set(organizationId, { credentialId, key, account, privateKey });
    return { address: account.address, providerWalletId: `${organizationId}/${randomBytes(4).toString('hex')}-wallet` };
  }

  function stamped(person, header, body) {
    try {
      const stamp = JSON.parse(header);
      const client = JSON.parse(Buffer.from(stamp.clientDataJson, 'base64url').toString('utf8'));
      const authenticator = Buffer.from(stamp.authenticatorData, 'base64url');
      const challenge = Buffer.from(sha256(body).toString('hex'), 'utf8').toString('base64url');
      return (
        stamp.credentialId === person.credentialId &&
        client.type === 'webauthn.get' &&
        client.challenge === challenge &&
        (origins === null || origins.includes(client.origin)) &&
        (authenticator[32] & 0x05) === 0x05 &&
        verify(
          'sha256',
          Buffer.concat([authenticator, sha256(Buffer.from(stamp.clientDataJson, 'base64url'))]),
          { key: person.key, dsaEncoding: 'der' },
          Buffer.from(stamp.signature, 'base64url'),
        )
      );
    } catch {
      return false;
    }
  }

  async function sign(path, person, { type, parameters: p }) {
    if (p?.signWith !== person.account.address) return null;
    if (path === 'sign_transaction' && type === 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2') {
      if (p.type !== 'TRANSACTION_TYPE_ETHEREUM' || !/^02(?:[0-9a-f]{2})+$/i.test(p.unsignedTransaction ?? '')) return null;
      const signed = await person.account.signTransaction(viem.parseTransaction(`0x${p.unsignedTransaction}`));
      return { signTransactionResult: { signedTransaction: signed.slice(2) } };
    }
    if (path === 'sign_raw_payload' && type === 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2') {
      if (p.encoding !== 'PAYLOAD_ENCODING_HEXADECIMAL' || p.hashFunction !== 'HASH_FUNCTION_NO_OP') return null;
      const { r, s, yParity } = await accounts.sign({ hash: p.payload, privateKey: person.privateKey });
      return { signRawPayloadResult: { r: r.slice(2), s: s.slice(2), v: yParity ? '01' : '00' } };
    }
    return null;
  }

  /** `path`: what stands after `/public/v1/submit/`. `stamp`: the header `X-Stamp-WebAuthn`. */
  async function submit(path, stamp, body) {
    const instead = await faults.before?.({ path, body });
    if (instead) return instead;
    let request;
    try {
      request = JSON.parse(body);
    } catch {
      return no(400, 'invalid request body');
    }
    const person = people.get(request.organizationId);
    if (!person) return no(404, 'organization not found');
    if (!stamped(person, stamp, body)) return no(401, 'could not verify WebAuthN signature');
    const age = now() - Number(request.timestampMs);
    if (!(age <= HOUR_MS)) return no(400, 'activity timestamp is not current');
    if (age < -300_000) return no(400, 'activity timestamp is in the future');
    const fingerprint = `sha256:${sha256(body).toString('hex')}`;
    if (!activities.has(fingerprint)) {
      const result = await sign(path, person, request).catch(() => null);
      if (!result) return no(400, 'invalid activity');
      signatures += 1;
      activities.set(fingerprint, {
        id: randomBytes(8).toString('hex'),
        organizationId: request.organizationId,
        status: 'ACTIVITY_STATUS_COMPLETED',
        type: request.type,
        result,
        votes: [],
        fingerprint,
        canApprove: false,
        canReject: false,
      });
    }
    const activity = activities.get(fingerprint);
    return { status: 200, body: { activity: faults.spoil ? await faults.spoil(activity, person) : activity } };
  }

  return { join, submit, faults, signatures: () => signatures };
}

/** A passkey without a device, for a test without a browser. `assert` has the shape of the page's own `assertWalletPasskey`. */
export function standInPasskey({ origin = 'https://app.example' } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const credentialId = randomBytes(16).toString('base64url');
  let asked = 0;
  return {
    credentialId,
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    asked: () => asked,
    async assert(challenge) {
      asked += 1;
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const authenticator = Buffer.concat([sha256(new URL(origin).hostname), Buffer.from([0x05]), Buffer.alloc(4)]);
      const signature = signWith('sha256', Buffer.concat([authenticator, sha256(client)]), { key: privateKey, dsaEncoding: 'der' });
      return {
        ok: true,
        data: {
          credentialId,
          clientDataJSON: client.toString('base64url'),
          authenticatorData: authenticator.toString('base64url'),
          signature: signature.toString('base64url'),
        },
      };
    },
  };
}
