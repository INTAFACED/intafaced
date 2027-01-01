/**
 * Stands in for the provider of the wallet that opens with a passkey, in tests and walks. It answers as that provider's documentation says it does
 * (docs.turnkey.com: "Sign transaction", "Sign raw payload", "Stamps", "Activities" and "Errors", read on 30 December 2026; "Email auth & recovery",
 * "Export wallets", "Root quorum" and "Enclave secure channels", read on 1 January 2027), and it is as strict:
 *
 * - The stamp has to be a real signature of a passkey it knows, over the SHA-256 of the exact body, and of somebody's own sub-organisation. Or of the page's own
 *   key, once a mailed code proved that the key belongs to the address its owner set. Or, for what the app's service may ask, of that service's key.
 * - `timestampMs` is at most an hour old. The same body again is the same activity: the same answer, and no second signature.
 * - It takes a transaction as the bytes to sign, without 0x, and gives the signed one back in the same way. It sends nothing.
 * - A wallet's key leaves it only sealed for the page that asked, and a code comes back only sealed for it. Both by RFC 9180, written here on its own, so that the
 *   page's way to do it is held against another one.
 *
 * It keeps every key in memory and never talks to anybody. `signatures` counts what the real one would send a bill for, `mailed` is everybody's mailbox.
 */
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  createPublicKey,
  ECDH,
  generateKeyPairSync,
  randomBytes,
  randomInt,
  sign as signWith,
  verify,
} from 'node:crypto';
import { createServer } from 'node:http';

const sha256 = (data) => createHash('sha256').update(data).digest();
const HOUR_MS = 3_600_000;
const CODE_MS = 600_000;
const no = (status, message) => ({ status, body: { code: status === 429 ? 8 : 3, message, details: [], turnkeyErrorCode: '' } });
const id = () => `${randomBytes(4).toString('hex')}-${randomBytes(4).toString('hex')}`;

// ---------------------------------------------------------------- sealed for one reader

const mac = (key, ...parts) =>
  createHmac('sha256', key)
    .update(Buffer.concat(parts.map((x) => Buffer.from(x))))
    .digest();
const KEM = Buffer.concat([Buffer.from('KEM'), Buffer.from([0, 0x10])]);
const SUITE = Buffer.concat([Buffer.from('HPKE'), Buffer.from([0, 0x10, 0, 1, 0, 2])]);
const extract = (salt, suite, label, from) => mac(salt, 'HPKE-v1', suite, label, from);
const expand = (prk, suite, label, info, n) => mac(prk, [0, n], 'HPKE-v1', suite, label, info, [1]).subarray(0, n);
function keysOf(shared, from, to) {
  const secret = expand(extract('', KEM, 'eae_prk', shared), KEM, 'shared_secret', Buffer.concat([from, to]), 32);
  const context = Buffer.concat([Buffer.from([0]), extract('', SUITE, 'psk_id_hash', ''), extract('', SUITE, 'info_hash', 'turnkey_hpke')]);
  const prk = extract(secret, SUITE, 'secret', '');
  return [expand(prk, SUITE, 'key', context, 32), expand(prk, SUITE, 'base_nonce', context, 12)];
}
function seal(to, plain) {
  const own = createECDH('prime256v1');
  const from = own.generateKeys();
  const [key, iv] = keysOf(own.computeSecret(to), from, to);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.concat([from, to]));
  return {
    encappedPublic: from.toString('hex'),
    ciphertext: Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString('hex'),
  };
}
function unseal(own, { encappedPublic, ciphertext }) {
  const [from, to, all] = [Buffer.from(encappedPublic, 'hex'), own.getPublicKey(), Buffer.from(ciphertext, 'hex')];
  const [key, iv] = keysOf(own.computeSecret(from), from, to);
  const open = createDecipheriv('aes-256-gcm', key, iv)
    .setAAD(Buffer.concat([from, to]))
    .setAuthTag(all.subarray(-16));
  return Buffer.concat([open.update(all.subarray(0, -16)), open.final()]);
}

const spki = (raw) =>
  createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33, 65).toString('base64url') },
    format: 'jwk',
  });
const fromShort = (hex) => spki(ECDH.convertKey(hex, 'prime256v1', 'hex', undefined, 'uncompressed'));
const isOf = (key, body, signature) => verify('sha256', Buffer.from(body), { key, dsaEncoding: 'der' }, signature);

/** One of its sealed machines: whoever reads what it signed knows that it wrote that. */
function machine() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const name = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('hex');
  return {
    name,
    says(data) {
      const bytes = Buffer.from(JSON.stringify(data));
      const dataSignature = signWith('sha256', bytes, { key: privateKey, dsaEncoding: 'der' }).toString('hex');
      return JSON.stringify({ version: 'v1.0.0', enclaveQuorumPublic: name, dataSignature, data: bytes.toString('hex') });
    },
  };
}

/** The public key of a passkey, out of what the browser gave when it was made. */
function keyOfPasskey({ credentialId, clientDataJson, attestationObject }, challenge) {
  const client = JSON.parse(Buffer.from(clientDataJson, 'base64url').toString('utf8'));
  if (client.type !== 'webauthn.create' || client.challenge !== challenge) throw new Error('another registration');
  const all = Buffer.from(attestationObject, 'base64url');
  const at = all.indexOf(Buffer.from(credentialId, 'base64url'));
  const [x, y] = [0x21, 0x22].map((name) => all.indexOf(Buffer.from([name, 0x58, 0x20]), at) + 3);
  if (at < 0 || x < 3 || y < 3) throw new Error('no key in it');
  return spki(Buffer.concat([Buffer.from([4]), all.subarray(x, x + 32), all.subarray(y, y + 32)]));
}

/** `viem` and its `accounts`, handed in, so that whoever uses this brings the one it has. `service`: the public key of the app's service, and its organisation. */
export function standInOwnerProvider({ viem, accounts, now = Date.now, origins = null, service = null }) {
  const people = new Map();
  const activities = new Map();
  const codes = new Map();
  const mailed = [];
  const [givesKeys, takesCodes] = [machine(), machine()];
  /** `spoil`: changes what comes back. `before`: answers instead of it, or null. For planted faults. `openDoor`: anybody may have a code sent. */
  const faults = { spoil: null, before: null, openDoor: false };
  let signatures = 0;

  function add({ passkeys, name = '', privateKey = `0x${randomBytes(32).toString('hex')}` }) {
    const organizationId = `${randomBytes(4).toString('hex')}-stand-in`;
    const person = {
      name,
      organizationId,
      userId: id(),
      walletId: `${randomBytes(4).toString('hex')}-wallet`,
      email: '',
      passkeys,
      privateKey,
    };
    people.set(organizationId, Object.assign(person, { account: accounts.privateKeyToAccount(privateKey) }));
    return person;
  }
  function join({ credentialId, publicKey, privateKey }) {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
    const person = add({ passkeys: [{ id: id(), credentialId, key }], ...(privateKey ? { privateKey } : {}) });
    return { address: person.account.address, providerWalletId: `${person.organizationId}/${person.walletId}` };
  }

  function byPasskey(person, header, body) {
    const stamp = JSON.parse(header);
    const one = person.passkeys.find((x) => x.credentialId === stamp.credentialId);
    const client = JSON.parse(Buffer.from(stamp.clientDataJson, 'base64url').toString('utf8'));
    const authenticator = Buffer.from(stamp.authenticatorData, 'base64url');
    const challenge = Buffer.from(sha256(body).toString('hex'), 'utf8').toString('base64url');
    return (
      one !== undefined &&
      client.type === 'webauthn.get' &&
      client.challenge === challenge &&
      (origins === null || origins.includes(client.origin)) &&
      (authenticator[32] & 0x05) === 0x05 &&
      isOf(
        one.key,
        Buffer.concat([authenticator, sha256(Buffer.from(stamp.clientDataJson, 'base64url'))]),
        Buffer.from(stamp.signature, 'base64url'),
      )
    );
  }
  /** The page's own key, which a mailed code showed to be this person's. */
  function byCode(person, header, body) {
    const stamp = JSON.parse(header);
    const proof = [...codes.values()].find((x) => x.token === stamp.publicKeyAttestation);
    return (
      stamp.scheme === 'STAMP_ATTESTED_SCHEME_P256_VERIFICATION_TOKEN' &&
      proof?.token !== undefined &&
      now() < proof.tokenUntil &&
      proof.publicKey === stamp.publicKey &&
      person.email !== '' &&
      proof.contact === person.email &&
      isOf(fromShort(stamp.publicKey), body, Buffer.from(stamp.signature, 'hex'))
    );
  }
  const byService = (header, body) => {
    const stamp = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    return (
      service !== null &&
      stamp.publicKey === service.publicKey &&
      stamp.scheme === 'SIGNATURE_SCHEME_TK_API_P256' &&
      isOf(fromShort(stamp.publicKey), body, Buffer.from(stamp.signature, 'hex'))
    );
  };
  const holds = (check) => {
    try {
      return check() === true;
    } catch {
      return false;
    }
  };

  const made = ({ authenticatorName, challenge, attestation }) => ({
    id: id(),
    name: authenticatorName,
    credentialId: attestation.credentialId,
    key: keyOfPasskey(attestation, challenge),
  });
  /** What only the wallet's own owner has done. The names are the provider's. */
  const OWNERS = {
    async sign_transaction(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2' || p.signWith !== person.account.address) return null;
      if (p.type !== 'TRANSACTION_TYPE_ETHEREUM' || !/^02(?:[0-9a-f]{2})+$/i.test(p.unsignedTransaction ?? '')) return null;
      const signed = await person.account.signTransaction(viem.parseTransaction(`0x${p.unsignedTransaction}`));
      signatures += 1;
      return { signTransactionResult: { signedTransaction: signed.slice(2) } };
    },
    async sign_raw_payload(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2' || p.signWith !== person.account.address) return null;
      if (p.encoding !== 'PAYLOAD_ENCODING_HEXADECIMAL' || p.hashFunction !== 'HASH_FUNCTION_NO_OP') return null;
      const { r, s, yParity } = await accounts.sign({ hash: p.payload, privateKey: person.privateKey });
      signatures += 1;
      return { signRawPayloadResult: { r: r.slice(2), s: s.slice(2), v: yParity ? '01' : '00' } };
    },
    async export_wallet_account(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_EXPORT_WALLET_ACCOUNT' || p.address !== person.account.address) return null;
      const sealed = seal(Buffer.from(p.targetPublicKey, 'hex'), Buffer.from(person.privateKey.slice(2), 'hex'));
      return {
        exportWalletAccountResult: {
          address: p.address,
          exportBundle: givesKeys.says({ ...sealed, organizationId: person.organizationId }),
        },
      };
    },
    async create_authenticators(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_CREATE_AUTHENTICATORS_V2' || p.userId !== person.userId || !p.authenticators?.length) return null;
      const all = p.authenticators.map(made);
      if (all.some((one) => person.passkeys.some((x) => x.credentialId === one.credentialId))) return null;
      person.passkeys.push(...all);
      return { createAuthenticatorsResult: { authenticatorIds: all.map((one) => one.id) } };
    },
    async delete_authenticators(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_DELETE_AUTHENTICATORS' || p.userId !== person.userId) return null;
      if (!p.authenticatorIds.every((one) => person.passkeys.some((x) => x.id === one))) return null;
      // Somebody without any way in could never do anything again.
      if (person.passkeys.length === p.authenticatorIds.length && !person.email) return null;
      person.passkeys = person.passkeys.filter((x) => !p.authenticatorIds.includes(x.id));
      return { deleteAuthenticatorsResult: { authenticatorIds: p.authenticatorIds } };
    },
    async update_user_email(person, type, p) {
      if (type !== 'ACTIVITY_TYPE_UPDATE_USER_EMAIL' || p.userId !== person.userId || typeof p.userEmail !== 'string') return null;
      person.email = p.userEmail;
      return { updateUserEmailResult: { userId: person.userId } };
    },
  };
  /** What the app's service may have done. It opens no wallet with any of it. */
  const SERVICES = {
    async create_sub_organization(type, p) {
      const [owner, ...others] = p.rootUsers;
      if (type !== 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8' || others.length > 0 || p.rootQuorumThreshold !== 1) return null;
      const person = add({ name: p.subOrganizationName, passkeys: owner.authenticators.map(made) });
      const wallet = { walletId: person.walletId, addresses: [person.account.address] };
      return { createSubOrganizationResultV8: { subOrganizationId: person.organizationId, rootUserIds: [person.userId], wallet } };
    },
    async init_otp(type, p) {
      if (type !== 'ACTIVITY_TYPE_INIT_OTP_V3' || p.otpType !== 'OTP_TYPE_EMAIL' || !p.appName || !p.contact?.includes('@')) return null;
      if (Number(p.expirationSeconds ?? 300) > 600) return null;
      const own = createECDH('prime256v1');
      const targetPublic = own.generateKeys('hex');
      const length = p.otpLength ?? 9;
      // Letters and digits is what it sends where nobody says otherwise, and this stands in for no such code.
      if (p.alphanumeric !== false || !(length >= 6 && length <= 9)) return null;
      const code = String(randomInt(0, 10 ** length)).padStart(length, '0');
      const otpId = id();
      codes.set(otpId, { own, code, contact: p.contact, until: now() + Number(p.expirationSeconds ?? 300) * 1000, tries: 3 });
      mailed.push({ to: p.contact, code, at: now() });
      return { initOtpResultV2: { otpId, otpEncryptionTargetBundle: takesCodes.says({ targetPublic }) } };
    },
    async verify_otp(type, p) {
      const it = codes.get(p.otpId);
      if (type !== 'ACTIVITY_TYPE_VERIFY_OTP_V2' || !it || it.token || now() > it.until || it.tries === 0) return null;
      it.tries -= 1;
      const said = JSON.parse(unseal(it.own, JSON.parse(p.encryptedOtpBundle)).toString('utf8'));
      if (said.otp_code !== it.code || !/^0[23][0-9a-f]{64}$/.test(said.public_key)) return null;
      const token = `stand-in.${randomBytes(24).toString('base64url')}`;
      Object.assign(it, { token, publicKey: said.public_key, tokenUntil: now() + Number(p.expirationSeconds ?? 3600) * 1000 });
      return { verifyOtpResult: { verificationToken: token } };
    },
  };
  const QUERIES = {
    list_suborgs: ({ filterType, filterValue }) => ({
      organizationIds: [...people.values()].filter((x) => filterType === 'NAME' && x.name === filterValue).map((x) => x.organizationId),
    }),
    list_wallets: (_, person) => ({ wallets: [{ walletId: person.walletId, walletName: 'INTAFACED wallet' }] }),
    list_wallet_accounts: (_, person) => ({ accounts: [{ path: "m/44'/60'/0'/0/0", address: person.account.address }] }),
    list_users: (_, person) => ({
      users: [
        {
          userId: person.userId,
          userName: 'wallet owner',
          ...(person.email ? { userEmail: person.email } : {}),
          authenticators: person.passkeys.map((x) => ({ authenticatorId: x.id, credentialId: x.credentialId })),
        },
      ],
    }),
    get_organization_configs: () => ({
      configs: {
        features: [{ name: 'FEATURE_NAME_OTP_EMAIL_AUTH' }, ...(faults.openDoor ? [{ name: 'FEATURE_NAME_AUTH_PROXY' }] : [])],
      },
    }),
  };

  async function run(path, body, request, work) {
    const age = now() - Number(request.timestampMs);
    if (!(age <= HOUR_MS)) return no(400, 'activity timestamp is not current');
    if (age < -300_000) return no(400, 'activity timestamp is in the future');
    const fingerprint = `sha256:${sha256(body).toString('hex')}`;
    if (!activities.has(fingerprint)) {
      const result = await work().catch(() => null);
      if (!result) return no(400, 'invalid activity');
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
    return { status: 200, body: { activity: activities.get(fingerprint) } };
  }
  const read = (body) => {
    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  };

  /** `path`: what stands after `/public/v1/submit/`. `stamp`: the header `X-Stamp-WebAuthn`, and `attested` the header `X-Stamp-Attested`. */
  async function submit(path, stamp, body, attested = null) {
    const instead = await faults.before?.({ path, body });
    if (instead) return instead;
    const request = read(body);
    if (!request) return no(400, 'invalid request body');
    const person = people.get(request.organizationId);
    if (!person) return no(404, 'organization not found');
    const isTheirs = attested ? holds(() => byCode(person, attested, body)) : holds(() => byPasskey(person, stamp, body));
    if (!isTheirs) return no(401, 'could not verify WebAuthN signature');
    const work = Object.hasOwn(OWNERS, path) ? OWNERS[path] : null;
    if (!work) return no(404, 'not found');
    const done = await run(path, body, request, () => work(person, request.type, request.parameters ?? {}));
    return done.status === 200 && faults.spoil ? { status: 200, body: { activity: await faults.spoil(done.body.activity, person) } } : done;
  }

  /** What the app's service asks, by its own stamp. `path`: what stands after `/public/v1/`. */
  async function ask(path, stamp, body) {
    const instead = await faults.before?.({ path, body });
    if (instead) return instead;
    const request = read(body);
    if (!request) return no(400, 'invalid request body');
    if (!holds(() => byService(stamp, body))) return no(401, 'could not verify api key signature');
    const [kind, name] = path.split('/');
    if (kind === 'submit' && Object.hasOwn(SERVICES, name)) {
      if (request.organizationId !== service.organizationId) return no(403, 'not allowed');
      return run(name, body, request, () => SERVICES[name](request.type, request.parameters ?? {}));
    }
    if (kind !== 'query' || !Object.hasOwn(QUERIES, name)) return no(404, 'not found');
    const person = people.get(request.organizationId);
    if (!person && request.organizationId !== service.organizationId) return no(404, 'organization not found');
    return { status: 200, body: QUERIES[name](request, person) };
  }

  return {
    join,
    submit,
    ask,
    faults,
    signatures: () => signatures,
    mailed,
    /** What the page has to hold as the provider's own two signatures. */
    signers: { givesKeys: givesKeys.name, takesCodes: takesCodes.name },
    personAt: (providerWalletId) => people.get(providerWalletId.split('/')[0]),
  };
}

/** The organisation and the key with which a test stack's own service asks it. Worked out from these words, so it is nobody's key and worth nothing. */
export function standInService() {
  const own = createECDH('prime256v1');
  own.setPrivateKey(sha256('the stand-in for the provider of wallets, on a test stack'));
  return {
    organizationId: 'aaaa0000-0000-4000-8000-00000000aaaa',
    publicKey: own.getPublicKey('hex', 'compressed'),
    privateKey: own.getPrivateKey('hex').padStart(64, '0'),
  };
}

const KINDS = 'content-type, x-stamp, x-stamp-webauthn, x-stamp-attested';
/** The same on this machine's own address, for a whole stack: its service asks there, and a walk leads the page there too. */
export async function standInHost(provider, port = 0) {
  const server = createServer((req, res) => {
    const say = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': KINDS,
        'access-control-allow-methods': 'POST',
      });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const parts = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', () => {
      if (req.method === 'OPTIONS') return say(204);
      const path = /^\/public\/v1\/((?:submit|query)\/[a-z_]+)$/.exec(req.url ?? '')?.[1];
      if (!path || req.method !== 'POST') return say(404, { code: 5, message: 'not found' });
      const [body, stamp] = [Buffer.concat(parts).toString('utf8'), req.headers['x-stamp']];
      const answer = stamp
        ? provider.ask(path, stamp, body)
        : provider.submit(
            path.slice('submit/'.length),
            req.headers['x-stamp-webauthn'] ?? null,
            body,
            req.headers['x-stamp-attested'] ?? null,
          );
      return answer.then(
        ({ status, body: says }) => say(status, says),
        () => say(500, { code: 13, message: 'internal error' }),
      );
    });
  });
  await new Promise((up, no) => server.once('error', no).listen(port, '127.0.0.1', up));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((shut) => (server.close(shut), server.closeAllConnections())),
  };
}

const cbor = (major, n) =>
  Buffer.from(n < 24 ? [(major << 5) | n] : n < 256 ? [(major << 5) | 24, n] : [(major << 5) | 25, n >> 8, n & 255]);
const cborOf = (major, bytes) => Buffer.concat([cbor(major, bytes.length), bytes]);

/** A passkey without a device, for a test without a browser. `assert` has the shape of the page's own `assertWalletPasskey`, `made` that of its making. */
export function standInPasskey({ origin = 'https://app.example', synced = false } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const id = randomBytes(16);
  const credentialId = id.toString('base64url');
  const site = sha256(new URL(origin).hostname);
  const flags = synced ? 0x1d : 0x05;
  const spkiKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  const clientOf = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  let asked = 0;
  return {
    credentialId,
    publicKey: spkiKey,
    asked: () => asked,
    made() {
      const challenge = randomBytes(32).toString('base64url');
      const { x, y } = publicKey.export({ format: 'jwk' });
      const [X, Y] = [x, y].map((half) => cborOf(2, Buffer.from(half, 'base64url')));
      const cose = Buffer.concat([Buffer.from([0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21]), X, Buffer.from([0x22]), Y]);
      const authData = Buffer.concat([site, Buffer.from([flags | 0x40]), Buffer.alloc(20), Buffer.from([0, id.length]), id, cose]);
      const text = (word) => cborOf(3, Buffer.from(word));
      const attestation = Buffer.concat([
        cbor(5, 3),
        text('fmt'),
        text('none'),
        text('attStmt'),
        cbor(5, 0),
        text('authData'),
        cborOf(2, authData),
      ]);
      return {
        credentialId,
        publicKey: spkiKey,
        algorithm: -7,
        registration: {
          challenge,
          clientDataJson: clientOf('webauthn.create', challenge).toString('base64url'),
          attestationObject: attestation.toString('base64url'),
          transports: ['internal'],
        },
      };
    },
    async assert(challenge) {
      asked += 1;
      const client = clientOf('webauthn.get', challenge);
      const authenticator = Buffer.concat([site, Buffer.from([flags]), Buffer.alloc(4)]);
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
