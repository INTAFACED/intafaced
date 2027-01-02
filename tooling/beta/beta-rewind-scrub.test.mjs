import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { brotliCompressSync, gunzipSync, gzipSync } from 'node:zlib';
import {
  REDACTED,
  actorHash,
  assertZeroLeaks,
  classifyHttpPath,
  findSecretLeaks,
  projectAuthResponse,
  projectMeResponse,
  projectWalletResponse,
  scrubDeep,
  scrubHttpExchange,
  scrubInputEvent,
  scrubRoute,
  scrubStorageEntry,
  scrubString,
  scrubTogetherResponse,
  syntheticUserId,
} from './beta-rewind-scrub.mjs';
import {
  LIVE_REWIND_DIR,
  MAX_DECOMPRESSED_BYTES,
  RETENTION_MS,
  RewindStore,
  decompressBounded,
  deleteActorTapes,
  hourKeyOf,
  isRewindAllowed,
  pruneExpired,
  refuseLiveFilesUnderTest,
  standInAddresses,
} from './beta-rewind-store.mjs';
import { createRewindWorker } from './beta-rewind-worker.mjs';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
const PUBLIC_WALLET_ADDR = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-rewind-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function buildPlantedSecrets() {
  const realEmail = 'alice.beta@example.org';
  const encodedEmail = 'alice.beta%40example.org';
  const viewerSlug = 'alice-beta-example-org-1234567890';
  const testEmail = `${viewerSlug}.1@local-test.invalid`;
  const realUserId = '11111111-2222-4333-8444-555555555555';
  const jwtHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const jwtPayload = Buffer.from(
    JSON.stringify({
      sub: realUserId,
      tier: 'full',
      trd: true,
      email: realEmail,
      iat: 1_798_170_000,
      exp: 1_798_173_600,
    }),
  ).toString('base64url');
  const randHex = (bytes) => randomBytes(bytes).toString('hex');
  const randBase32 = (len) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bytes = randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i += 1) out += alphabet[bytes[i] & 31];
    return out;
  };
  const randConsonantWord = () => {
    const letters = 'bcdfghjklmnpqrstvwxz';
    const bytes = randomBytes(6);
    let out = '';
    for (let i = 0; i < 6; i += 1) out += letters[bytes[i] % letters.length];
    return out;
  };
  const jwt = `${jwtHeader}.${jwtPayload}.${randomBytes(24).toString('base64url')}`;
  const signerTicket = `stkt_${randHex(12)}`;
  const hexKey0x = `0x${randHex(32)}`;
  const hexKeyBare = randHex(32);
  const pemKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const ifcApiKey = `ifc_${randHex(12)}`;
  const refreshCookieVal = `rt_${randHex(12)}`;
  const cfAuthVal = `cf_${randHex(12)}`;
  const cfAssertVal = `${jwtHeader}.${Buffer.from(JSON.stringify({ email: realEmail })).toString('base64url')}.${randomBytes(16).toString('base64url')}`;
  const bearerVal = `Bearer ${jwt}`;
  // Fixed six-digit code disjoint from test timestamps and deterministic hashes so raw disk scans never false-match index metadata (#18691).
  const mailedCode = '549273';
  const userPwd = `U${randHex(6)}!9a`;
  const tourPwd = `T${randHex(6)}!7z`;
  const totpUri = `otpauth://totp/Intafaced:${realEmail}?secret=${randBase32(16)}&issuer=Intafaced`;
  const recoveryCode = `A${randBase32(3)}1-B${randBase32(3)}2`;
  const recoveryPhrase = Array.from({ length: 12 }, randConsonantWord).join(' ');
  const mailLinkToken = `mltok_${randHex(10)}`;
  const mailLinkAccess = `mlacc_${randHex(10)}`;
  const keptTradingKeyName = 'intafaced.kept-trading-key:user1';
  const keptTradingKeyVal = `kept_${randHex(10)}`;
  const supportGuestKey = 'support-guest-access';
  const supportGuestVal = `sga_${randHex(10)}`;

  return {
    realEmail,
    encodedEmail,
    viewerSlug,
    testEmail,
    realUserId,
    jwt,
    signerTicket,
    hexKey0x,
    hexKeyBare,
    pemKey,
    ifcApiKey,
    refreshCookieVal,
    cfAuthVal,
    cfAssertVal,
    bearerVal,
    mailedCode,
    userPwd,
    tourPwd,
    totpUri,
    recoveryCode,
    recoveryPhrase,
    mailLinkToken,
    mailLinkAccess,
    keptTradingKeyName,
    keptTradingKeyVal,
    supportGuestKey,
    supportGuestVal,
  };
}

function collectAllDiskText(dir) {
  const chunks = [];
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name === 'salt') continue;
      const buf = fs.readFileSync(full);
      chunks.push({ file: full, text: buf.toString('utf8') });
      if (entry.name.endsWith('.gz')) {
        chunks.push({ file: `${full} (gunzipped)`, text: gunzipSync(buf).toString('utf8') });
      }
    }
  };
  walk(dir);
  return chunks;
}

// Catches: auth.refresh / auth.outerLogin / users.me projections leaking JWTs, emails, handles, or breaking KycLadderLevel/UUID shapes (project-state#5648); types do not cover zero-dep ESM scrubbing.
test('auth and me projections keep scalar tier/trd/UUIDv4 and drop JWTs, emails, and real handles', () => {
  const s = buildPlantedSecrets();
  const salt = Buffer.alloc(32, 0x42);
  const nowMs = 1_798_170_100_000;

  const authRes = projectAuthResponse(
    {
      result: {
        data: {
          accessToken: s.jwt,
          refreshToken: s.refreshCookieVal,
          userId: s.realUserId,
          email: s.realEmail,
          expiresAt: new Date(nowMs + 900_000).toISOString(),
        },
      },
    },
    salt,
    nowMs,
  );

  assert.equal(authRes.authenticated, true);
  assert.match(authRes.syntheticUserId, UUID_V4_RE);
  assert.notEqual(authRes.syntheticUserId, s.realUserId);
  assert.equal(authRes.tier, 'full');
  assert.equal(authRes.trd, true);
  assert.equal(authRes.ttlSeconds, 900);
  assert.deepEqual(Object.keys(authRes).sort(), ['authenticated', 'syntheticUserId', 'tier', 'trd', 'ttlSeconds']);
  assertZeroLeaks(JSON.stringify(authRes), { viewerEmail: s.realEmail, viewerToken: s.viewerSlug });

  // Invalid or numeric tier claim must be dropped to null (never trusted or passed through).
  const badTierHeader = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const badTierPayload = Buffer.from(JSON.stringify({ sub: s.realUserId, tier: 2, trd: 'yes' })).toString('base64url');
  const badTierRes = projectAuthResponse({ accessToken: `${badTierHeader}.${badTierPayload}.dummy_sig_1234` }, salt, nowMs);
  assert.equal(badTierRes.authenticated, true);
  assert.equal(badTierRes.tier, null);
  assert.equal(badTierRes.trd, null);

  // users.me and me share the exact same deterministic syntheticUserId and replace handle with 'replay_user'.
  const meRes = projectMeResponse(
    {
      result: {
        data: { userId: s.realUserId, handle: 'alice_real_handle', email: s.realEmail, phone: '+15551234567', emailVerified: true },
      },
    },
    salt,
  );
  assert.deepEqual(meRes, {
    syntheticUserId: authRes.syntheticUserId,
    handle: 'replay_user',
    emailVerified: true,
  });
  assert.equal(meRes.syntheticUserId, syntheticUserId(salt, s.realUserId));
  assertZeroLeaks(JSON.stringify(meRes), { viewerEmail: s.realEmail, viewerToken: s.viewerSlug });
});

// Catches: embeddedWallet.status / create leaking signerTicket or extra fields into replay tapes (project-state#5648); lint/types cannot enforce projection boundaries.
test('embeddedWallet projection preserves wallet metadata and explicitly drops signerTicket', () => {
  const s = buildPlantedSecrets();
  for (const endpoint of ['/api/protocol/trpc/embeddedWallet.status', '/api/protocol/trpc/embeddedWallet.create']) {
    assert.equal(classifyHttpPath(endpoint).mode, 'project_wallet');
    assert.equal(classifyHttpPath(endpoint).allowReqBody, false);

    const projected = projectWalletResponse({
      result: {
        data: {
          provider: { id: 'test-wallet', chainId: 8453 },
          wallet: {
            providerWalletId: 'wal_01test',
            address: PUBLIC_WALLET_ADDR,
            signerTicket: s.signerTicket,
            holdsKey: false,
            idempotencyKey: 'idem:123',
          },
          created: true,
        },
      },
    });
    assert.deepEqual(projected, {
      hasWallet: true,
      walletId: 'wal_01test',
      address: PUBLIC_WALLET_ADDR,
      chainId: 8453,
      keptInBrowser: false,
    });
    assert.equal(JSON.stringify(projected).includes(s.signerTicket), false);
    assertZeroLeaks(JSON.stringify(projected));
  }
});

// Catches: allowlist bypass via path traversal, encoded slashes, unallowlisted services, mixed tRPC batches, or /api/v1/together smuggling (project-state#5648).
test('HTTP endpoint classification is allowlist-first and scrubs /api/v1/together inner URLs independently', () => {
  const s = buildPlantedSecrets();
  const salt = Buffer.alloc(32, 0x11);

  assert.equal(classifyHttpPath('/__beta/state').mode, 'ignore');
  assert.equal(classifyHttpPath('/__tour/code').mode, 'ignore');
  assert.equal(classifyHttpPath('/__test-wallet-provider/sign').mode, 'ignore');

  // Traversal, undecodable, backslash, and encoded-slash paths are omitted fail-closed.
  for (const bad of [
    '/api/v1/venue/markets/%2e%2e/identity',
    '/api/../api/v1/venue/markets',
    '/api/v1/venue/%ZZ',
    '/api/v1/venue\\markets',
    '/api/v1/venue%2fmarkets',
    '//evil.example/api/v1/venue/markets',
  ]) {
    assert.deepEqual(classifyHttpPath(bad), { mode: 'omit', reason: 'invalid_path' });
  }

  // Allowlisted venue & trade tRPC paths vs request-body allowlist.
  assert.deepEqual(classifyHttpPath('/api/v1/venue/positions'), {
    mode: 'allow',
    allowReqBody: false,
    normalizedPath: '/api/v1/venue/positions',
  });
  assert.deepEqual(classifyHttpPath('/api/v1/venue/copy/leaders'), {
    mode: 'allow',
    allowReqBody: false,
    normalizedPath: '/api/v1/venue/copy/leaders',
  });
  assert.equal(classifyHttpPath('/api/v1/venue/preview').allowReqBody, true);
  assert.equal(classifyHttpPath('/api/v1/venue/prepare').allowReqBody, true);
  assert.equal(classifyHttpPath('/api/v1/venue/submit').allowReqBody, true);
  assert.equal(classifyHttpPath('/api/trade/trpc/facts.dayLines,facts.marketDays').mode, 'allow');
  assert.equal(classifyHttpPath('/api/trade/trpc/facts.dayLines,facts.marketDays').allowReqBody, false);
  assert.equal(classifyHttpPath('/api/trade/trpc/replay.run').allowReqBody, true);

  // Mixed tRPC batch with an unallowlisted procedure falls back to meta_only.
  assert.equal(classifyHttpPath('/api/trade/trpc/facts.dayLines,developerKeys.create').mode, 'meta_only');

  // Sensitive and unallowlisted services default strictly to meta_only.
  for (const denied of [
    '/api/identity/trpc/auth.login',
    '/api/identity/trpc/mfa.verify',
    '/api/identity/trpc/webauthn.authVerify',
    '/api/identity/trpc/developerKeys.create',
    '/api/identity/trpc/stepUp.confirm',
    '/api/protocol/trpc/embeddedWallet.read',
    '/api/support/trpc/tickets.list',
    '/api/notify/trpc/channels.list',
    '/api/p2p/v1/orders',
    '/api/pay/v1/transfers',
    '/api/bank/v1/accounts',
    '/api/v1/signals/webhook/123',
    '/api/identity/trpc/oauth.callback',
  ]) {
    const res = classifyHttpPath(denied);
    assert.equal(res.mode, 'meta_only', denied);
    assert.equal(res.allowReqBody, false, denied);
  }

  // Request body is allowed on safe trade POSTs (deeply scrubbed) and dropped on other paths.
  const submitEx = scrubHttpExchange({
    method: 'POST',
    rawUrl: '/api/v1/venue/submit',
    reqBody: { symbol: 'BTC-PERP', size: '0.1', signature: s.hexKey0x, signerTicket: s.signerTicket, rawSignature: s.hexKeyBare },
    resBody: { accepted: true, address: PUBLIC_WALLET_ADDR },
    salt,
  });
  assert.equal(submitEx.reqBody.symbol, 'BTC-PERP');
  assert.equal(submitEx.reqBody.signature, REDACTED);
  assert.equal(submitEx.reqBody.signerTicket, REDACTED);
  assert.equal(submitEx.reqBody.rawSignature, REDACTED);

  const posEx = scrubHttpExchange({
    method: 'POST',
    rawUrl: '/api/v1/venue/positions',
    reqBody: { shouldBeDropped: true },
    resBody: { positions: [] },
    salt,
  });
  assert.equal(posEx.reqBody, undefined);

  // /api/v1/together classifies each ask= inner URL independently.
  const togetherUrl =
    '/api/v1/together?ask=%2Fapi%2Fv1%2Fvenue%2Fpositions&ask=%2Fapi%2Fidentity%2Ftrpc%2Fauth.login&ask=%2Fapi%2Fprotocol%2Ftrpc%2FembeddedWallet.read';
  const together = scrubTogetherResponse(
    togetherUrl,
    {
      answers: [
        { status: 200, body: { positions: [{ symbol: 'BTC-PERP', size: '1.5', owner: PUBLIC_WALLET_ADDR }], leak: s.realEmail } },
        { status: 200, body: { accessToken: s.jwt, password: s.userPwd } },
        { status: 200, body: { signerTicket: s.signerTicket, privateKey: s.hexKey0x } },
      ],
    },
    { salt },
  );
  assert.equal(together.answers[0].status, 200);
  assert.equal(together.answers[0].body.positions[0].symbol, 'BTC-PERP');
  assert.equal(together.answers[0].body.positions[0].owner, PUBLIC_WALLET_ADDR);
  assert.equal(together.answers[0].body.leak, REDACTED);
  assert.deepEqual(together.answers[1], { status: 200, omitted: true, reason: 'not_allowlisted' });
  assert.deepEqual(together.answers[2], { status: 200, omitted: true, reason: 'not_allowlisted' });
  const text = JSON.stringify(together);
  assert.equal(text.includes(s.jwt), false);
  assert.equal(text.includes(s.signerTicket), false);
  assert.equal(text.includes(s.hexKey0x), false);
  assertZeroLeaks(text, { viewerEmail: s.realEmail, viewerToken: s.viewerSlug });
});

// Catches: a market's trading hours blanked like a sign-in, so that the replayed app refuses every list of markets; and a
// sign-in, code or token slipping through under the names that stay (project-state#5648).
test('trading hours and the decimals of a coin stay, and nothing else called session or token does', () => {
  const s = buildPlantedSecrets();
  const hours = {
    known: true,
    value: {
      state: 'closed',
      homeMarket: 'TEST exchange',
      offHoursMode: { known: false },
      offHoursBand: { known: false },
      offHoursMaxLeverageBps: null,
      reopensAt: '2026-12-28T14:30:00.000Z',
      offHoursRule: { known: true, value: 'TEST rule' },
    },
  };
  const kept = (session) => scrubDeep({ session }).session;
  assert.deepEqual(kept(hours), hours);
  assert.deepEqual(kept({ known: false }), { known: false });
  assert.deepEqual(scrubDeep({ tokenDecimals: 6 }), { tokenDecimals: 6 });

  for (const planted of [
    s.jwt,
    s.mailedCode,
    { id: s.jwt },
    { known: false, value: s.jwt },
    { known: false, id: s.jwt },
    { known: true, value: s.jwt },
    { known: true, value: { state: s.jwt } },
    { known: true, value: { ...hours.value, id: s.mailedCode } },
    { known: true, value: { ...hours.value, token: s.jwt } },
    [hours],
  ]) {
    assert.equal(kept(planted), REDACTED, JSON.stringify(planted));
  }
  // `/venue/market-rules` says each of them once, and which market has which.
  const column = { values: [{ known: false }, hours], of: [0, null, 1] };
  assert.deepEqual(kept(column), column);
  assert.deepEqual(kept({ values: [hours] }), { values: [hours] });
  for (const planted of [
    { values: [hours, s.jwt] },
    { values: s.jwt },
    { values: [hours], of: [s.mailedCode] },
    { values: [hours], of: s.jwt },
    { values: [hours], id: s.jwt },
  ]) {
    assert.equal(kept(planted), REDACTED, JSON.stringify(planted));
  }
  assert.equal(
    kept({ values: [{ known: true, value: { ...hours.value, homeMarket: s.realEmail } }] }).values[0].value.homeMarket,
    REDACTED,
  );
  // What stands inside the hours is scrubbed like everything else.
  assert.equal(kept({ known: true, value: { ...hours.value, homeMarket: s.realEmail } }).value.homeMarket, REDACTED);
  assert.equal(kept({ known: true, value: { ...hours.value, schedule: { token: s.mailedCode } } }).value.schedule.token, REDACTED);
  for (const planted of [Number(s.mailedCode), s.mailedCode, '6', 19, -1, 1.5]) {
    assert.equal(scrubDeep({ tokenDecimals: planted }).tokenDecimals, REDACTED, String(planted));
  }
  assert.equal(scrubDeep({ token: '6' }).token, REDACTED);
});

// Catches: the address or the name of an account somebody copied on a tape (project-state#5648).
test('of the copied account a tape keeps only that there is none', () => {
  const s = buildPlantedSecrets();
  const none = { reading: null, stands: PUBLIC_WALLET_ADDR, traded: true, copy: null, refused: null };
  const source = { address: '0x' + 'c'.repeat(40), name: 'TEST source' };
  const url = '/api/trade/trpc/accountCopy.get';
  const kept = (data, status = 200) => {
    const body = data && { result: { data } };
    const alone = scrubHttpExchange({ method: 'GET', rawUrl: url, resBody: body, salt: randomBytes(32) });
    const options = { salt: randomBytes(32), sessionId: 's' };
    const [shared] = scrubTogetherResponse('/api/v1/together?ask=' + url, { answers: [{ status, body }] }, options).answers;
    return [alone.resBody, shared.body];
  };
  assert.deepEqual(kept({ ...none, paidElsewhere: [source.address], chart: { a: 1 } }), [
    { result: { data: none } },
    { result: { data: none } },
  ]);
  for (const planted of [
    { ...none, copy: source },
    { ...none, reading: source },
    { ...none, refused: 'TEST' },
    { ...none, stands: s.realEmail },
    { ...none, traded: s.jwt },
    undefined,
  ]) {
    assert.deepEqual(kept(planted), [undefined, undefined], JSON.stringify(planted));
  }
  assert.equal(kept(none, 503)[1], undefined);
});

// Catches: a person's settings or the name of a list on a tape; and starred markets missing, so that a press hits another row
// (project-state#5648).
test('of the settings a tape keeps only the starred markets', () => {
  const s = buildPlantedSecrets();
  const part = { id: s.userPwd, title: s.realEmail, collapsed: false, symbols: ['BTC-PERP', 'flx:TSLA-USDC', s.jwt, s.realEmail, 7] };
  const lists = [{ id: 'watchlist', name: s.userPwd, flag: 'red', sections: [part], note: s.mailedCode }];
  const answer = (namespace, value) => ({ result: { data: { namespace, version: 3, value } } });
  const kept = (names, body) => {
    const rawUrl = '/api/identity/trpc/' + names;
    return scrubHttpExchange({ method: 'GET', rawUrl, resBody: body, salt: randomBytes(32) });
  };
  const none = { stars: { namespace: 'trade.watchlists', version: 3, value: null } };
  const me = { result: { data: { userId: s.realUserId, handle: s.userPwd } } };
  assert.deepEqual(kept('preferences.get', answer('trade.watchlists', null)).resBody, none);
  assert.deepEqual(kept('me,preferences.get', [me, answer('trade.watchlists', null)]).resBody, none);
  const full = kept('preferences.get,preferences.get', [answer('ui.view', { note: s.jwt }), answer('trade.watchlists', lists)]).resBody;
  assert.deepEqual(full.stars.value, [
    {
      id: 'watchlist',
      name: 'List 1',
      flag: null,
      sections: [{ id: 'part-0', title: 'Part 1', collapsed: false, symbols: ['BTC-PERP', 'flx:TSLA-USDC'] }],
    },
  ]);
  assertZeroLeaks(JSON.stringify(full), { viewerEmail: s.realEmail });
  for (const [names, body] of [
    ['preferences.get', answer('money.safe', { a: s.jwt })],
    ['me,preferences.get', [me, answer('protocol.address-watches', [PUBLIC_WALLET_ADDR])]],
    ['me,preferences.get', me],
    ['preferences.get', undefined],
  ]) {
    const { mode, resBody } = kept(names, body);
    assert.deepEqual([mode, resBody], ['meta_only', undefined], names);
  }
});

// Catches: the name of a question carrying what the tape may not hold, or a question of another person's kind of data.
test('a bundled answer keeps the name of its question without its secrets', () => {
  const s = buildPlantedSecrets();
  const ask = (url) => 'ask=' + encodeURIComponent(url);
  const url =
    '/api/v1/together?' +
    [
      ask('/api/v1/venue/candles?symbol=ETH-PERP&interval=1h&limit=240&token=' + s.mailLinkToken),
      ask('/api/trade/trpc/facts.pastPrices?input=' + encodeURIComponent(JSON.stringify({ email: s.realEmail }))),
      ask('/api/identity/trpc/auth.login?input=' + s.userPwd + '&code=' + s.mailedCode),
      ask('/api/../' + s.userPwd),
    ].join('&');
  const answers = Array.from({ length: 4 }, () => ({ status: 200, body: {} }));
  const { questions } = scrubTogetherResponse(url, { answers }, { salt: randomBytes(32), canaryContext: { viewerEmail: s.realEmail } });
  assert.equal(questions[0], '/api/v1/venue/candles symbol=ETH-PERP interval=1h limit=240');
  assert.match(questions[1], /^\/api\/trade\/trpc\/facts\.pastPrices input=/);
  assert.equal(questions[2], '/api/identity/trpc/auth.login');
  assert.equal(questions[3], null);
  const text = JSON.stringify(questions);
  for (const secret of [s.mailLinkToken, s.realEmail, s.userPwd, s.mailedCode]) assert.equal(text.includes(secret), false);
  assertZeroLeaks(text, { viewerEmail: s.realEmail });
});

// Catches: a free-form validator or clock value being retained in a cached reply.
test('cached answers keep only session-local validator equality and valid freshness stamps', () => {
  const s = buildPlantedSecrets();
  const salt = randomBytes(32);
  const etag = 'W/"' + randomBytes(8).toString('hex') + '"';
  const asOf = '2026-12-25T07:08:09.012Z';
  const url = '/api/v1/together?ask=/api/v1/venue/positions&ask=/api/identity/trpc/auth.login&ask=/api/v1/venue/tickers';
  const project = (sessionId) =>
    scrubTogetherResponse(
      url,
      {
        answers: [
          { status: 304, etag, asOf, reportedAt: s.realEmail, body: { value: s.userPwd } },
          { status: 304, etag, asOf },
          { status: 304, etag: s.jwt, asOf: s.userPwd },
        ],
      },
      { salt, sessionId },
    ).answers;
  const first = project('first');
  const alias = first[0].etag;
  assert.match(alias, /^W\/"[0-9a-f]{16}"$/);
  assert.notEqual(alias, etag);
  assert.equal(project('first')[0].etag, alias);
  assert.notEqual(project('second')[0].etag, alias);
  assert.deepEqual(first, [{ status: 304, etag: alias, asOf }, { status: 304, omitted: true, reason: 'not_allowlisted' }, { status: 304 }]);
  assertZeroLeaks(JSON.stringify(first), { viewerEmail: s.realEmail });
});

// Catches: deep scrubber missing secret key patterns, URL params, storage allowlist, input masking, or corrupting safe market symbols/error codes (project-state#5648).
test('deep scrubber, URL scrubber, storage allowlist, and input masking strip all planted secrets while preserving safe trading values', () => {
  const s = buildPlantedSecrets();
  const canaryContext = { viewerEmail: s.realEmail, viewerToken: s.viewerSlug, testAddresses: [s.testEmail] };

  // URL allowlist strips origin, #hash, and every sensitive param, keeping only allowlisted params with scrubbed values.
  const mailLink = `https://beta.intafaced.com/trade?symbol=BTC-PERP&token=${s.mailLinkToken}&code=${s.mailedCode}&email=${s.encodedEmail}&for=${s.realEmail}&redirect=/home&next=/desk&key=${s.ifcApiKey}&secret=${s.mailLinkAccess}&tab=positions#access=${s.mailLinkAccess}`;
  const scrubbedUrl = scrubRoute(mailLink, { canaryContext });
  assert.equal(scrubbedUrl, '/trade?symbol=BTC-PERP&tab=positions');

  // Allowlisted query values themselves are still scrubbed if a secret lands inside one.
  assert.equal(scrubRoute(`/trade?symbol=${s.realEmail}&market=ETH-USD`, { canaryContext }), '/trade?symbol=%5BREDACTED%5D&market=ETH-USD');

  // Storage allowlist drops every non-allowlisted key (even returning null so key name is never logged).
  assert.equal(scrubStorageEntry('localStorage', s.keptTradingKeyName, s.keptTradingKeyVal), null);
  assert.equal(scrubStorageEntry('localStorage', s.supportGuestKey, s.supportGuestVal), null);
  assert.equal(scrubStorageEntry('localStorage', 'intafaced-tour', '1'), null);
  assert.equal(scrubStorageEntry('sessionStorage', 'arbitrary.key', 'value'), null);

  assert.deepEqual(scrubStorageEntry('localStorage', 'intafaced.look.scheme', 'dark'), {
    area: 'localStorage',
    key: 'intafaced.look.scheme',
    value: 'dark',
  });
  assert.deepEqual(scrubStorageEntry('localStorage', 'glass:look-3', 'crisp'), {
    area: 'localStorage',
    key: 'glass:look-3',
    value: 'crisp',
  });
  assert.deepEqual(scrubStorageEntry('localStorage', 'intafaced.next.size.desk.plain', '100'), {
    area: 'localStorage',
    key: 'intafaced.next.size.desk.plain',
    value: '100',
  });
  assert.deepEqual(
    scrubStorageEntry(
      'localStorage',
      'intafaced.customer.view.v1',
      JSON.stringify({
        theme: 'dark',
        language: 'en',
        upColor: 'green',
        hideBalances: true,
        activeProfile: 'personal',
        secretExtra: s.ifcApiKey,
      }),
    ),
    {
      area: 'localStorage',
      key: 'intafaced.customer.view.v1',
      value: { theme: 'dark', language: 'en', upColor: 'green', hideBalances: true },
    },
  );

  // Input scrubber masks unnamed fields to length only; allowlisted trade fields keep clean values but mask secrets.
  const unnamed = scrubInputEvent({ type: 'input', target: 'login-code', value: s.mailedCode }, { canaryContext });
  assert.equal(unnamed.redacted, true);
  assert.equal(unnamed.length, s.mailedCode.length);
  assert.equal('value' in unnamed, false);

  const safeTradeInput = scrubInputEvent(
    { type: 'input', target: 'order-size', allowlistedTradeField: true, value: '0.25' },
    { canaryContext },
  );
  assert.equal(safeTradeInput.value, '0.25');
  assert.equal(safeTradeInput.redacted, undefined);

  const secretInTradeInput = scrubInputEvent(
    { type: 'input', target: 'order-size', allowlistedTradeField: true, value: s.recoveryPhrase },
    { canaryContext },
  );
  assert.equal(secretInTradeInput.redacted, true);
  assert.equal(secretInTradeInput.length, s.recoveryPhrase.length);
  assert.equal('value' in secretInTradeInput, false);

  // Deep scrubber catches all secret keys + all 10 string patterns while preserving safe venue/error fields.
  const dirty = {
    symbols: ['BTC-PERP', 'ETH-USD', 'SOL-USDC', 'XYZ-PERP', '1INCH-PERP'],
    publicAddress: PUBLIC_WALLET_ADDR,
    timestamp: 1_798_170_000_000,
    error: {
      data: {
        code: 'trade.insufficient_margin',
        intafacedCode: 'venue.order_rejected',
        appCode: 'order.below_min',
        httpStatus: 400,
        statusCode: 400,
        chainId: 8453,
      },
    },
    badError: {
      data: {
        code: s.mailedCode,
      },
    },
    topCode: s.recoveryCode,
    cookies: `ifc_rt=${s.refreshCookieVal}; CF_Authorization=${s.cfAuthVal}`,
    headers: {
      authorization: s.bearerVal,
      'cf-access-jwt-assertion': s.cfAssertVal,
      'x-beta-viewer': s.viewerSlug,
      'x-forwarded-for': '203.0.113.5',
    },
    freeText: [
      `email=${s.realEmail}`,
      `test=${s.testEmail}`,
      `enc=${s.encodedEmail}`,
      `slug=${s.viewerSlug}`,
      `jwt=${s.jwt}`,
      `hex0x=${s.hexKey0x}`,
      `hexbare=${s.hexKeyBare}`,
      `pem=${s.pemKey}`,
      `api=${s.ifcApiKey}`,
      `otp=${s.totpUri}`,
      `rec=${s.recoveryCode}`,
      `phrase=${s.recoveryPhrase}`,
      `code=${s.mailedCode}`,
      `code: ${s.mailedCode}`,
    ].join(' | '),
    password: s.userPwd,
    tourPassword: s.tourPwd,
    signerTicket: s.signerTicket,
  };

  const cleaned = scrubDeep(dirty, { canaryContext });
  assert.deepEqual(cleaned.symbols, ['BTC-PERP', 'ETH-USD', 'SOL-USDC', 'XYZ-PERP', '1INCH-PERP']);
  assert.equal(cleaned.publicAddress, PUBLIC_WALLET_ADDR);
  assert.equal(cleaned.timestamp, 1_798_170_000_000);
  assert.deepEqual(cleaned.error.data, {
    code: 'trade.insufficient_margin',
    intafacedCode: 'venue.order_rejected',
    appCode: 'order.below_min',
    httpStatus: 400,
    statusCode: 400,
    chainId: 8453,
  });
  assert.equal(cleaned.badError.data.code, REDACTED);
  assert.equal(cleaned.topCode, REDACTED);
  assert.equal(cleaned.password, REDACTED);
  assert.equal(cleaned.tourPassword, REDACTED);
  assert.equal(cleaned.signerTicket, REDACTED);

  const serialized = JSON.stringify(cleaned);
  for (const [name, secret] of Object.entries(s)) {
    if (
      name === 'realUserId' ||
      name === 'keptTradingKeyName' ||
      name === 'keptTradingKeyVal' ||
      name === 'supportGuestKey' ||
      name === 'supportGuestVal' ||
      name === 'mailLinkToken' ||
      name === 'mailLinkAccess'
    )
      continue;
    assert.equal(serialized.includes(secret), false, `leaked ${name}`);
  }
  assertZeroLeaks(serialized, canaryContext);

  // Normal prose with common English words is never corrupted by the 12-word recovery phrase rule.
  const prose = 'the order could not be placed because your balance is too low for this market';
  assert.equal(scrubString(prose), prose);
});

// Catches: end-to-end worker pipeline (including Brotli & gzip HTTP bodies, blob dedup, and tape hydration) ever persisting a single byte of any planted secret (project-state#5648).
test('createRewindWorker scrubs Brotli/gzip HTTP bodies and events end-to-end with zero planted bytes on disk', async (t) => {
  const dir = makeTempDir(t);
  // Deterministic test salt so derived actor/session hashes in index.ndjson and tapes never randomly contain mailedCode (#18691).
  fs.writeFileSync(path.join(dir, 'salt'), Buffer.alloc(32, 0x42), { mode: 0o600 });
  const s = buildPlantedSecrets();
  const alarms = [];
  const worker = createRewindWorker({ dir, onAlarm: (a) => alarms.push(a) });
  t.after(() => worker.close());

  const store = new RewindStore({ dir });
  const actor = actorHash(store.getSalt(), s.viewerSlug);
  assert.match(actor, /^a_[0-9a-f]{16}$/);
  assert.equal(actor.includes(s.viewerSlug), false);

  const canaryContext = { viewerEmail: s.realEmail, viewerToken: s.viewerSlug, testAddresses: [s.testEmail] };
  const baseTs = Date.UTC(2026, 11, 25, 10, 0, 0);

  // 1. Append header + mixed client events across two appends (verifying concatenated gzip member reading).
  assert.equal(
    worker.appendEvents({
      sessionId: 'sess_e2e_01',
      actor,
      ts: baseTs,
      header: {
        servedCommit: 'c74569b916',
        route: `https://beta.intafaced.com/trade?symbol=BTC-PERP&token=${s.mailLinkToken}&code=${s.mailedCode}#access=${s.mailLinkAccess}`,
      },
      events: [
        { type: 'storage', ts: baseTs + 1, area: 'localStorage', key: s.keptTradingKeyName, value: s.keptTradingKeyVal },
        { type: 'storage', ts: baseTs + 2, area: 'localStorage', key: s.supportGuestKey, value: s.supportGuestVal },
        { type: 'storage', ts: baseTs + 3, area: 'localStorage', key: 'intafaced.look.scheme', value: 'dark' },
        { type: 'input', ts: baseTs + 4, target: 'pwd', value: s.tourPwd },
        { type: 'input', ts: baseTs + 5, target: 'size', allowlistedTradeField: true, value: '1.25' },
        { type: 'fetch', ts: baseTs + 6, rid: 'rid_pos_1', route: '/trade?symbol=BTC-PERP' },
      ],
      canaryContext,
    }),
    true,
  );

  assert.equal(
    worker.appendEvents({
      sessionId: 'sess_e2e_01',
      actor,
      ts: baseTs + 1000,
      events: [
        {
          type: 'error',
          ts: baseTs + 1000,
          message: `failed for ${s.realEmail} / ${s.testEmail} / ${s.encodedEmail} code=${s.mailedCode} ${s.totpUri} ${s.recoveryCode} ${s.recoveryPhrase} ${s.pemKey} ${s.ifcApiKey}`,
        },
      ],
      canaryContext,
    }),
    true,
  );

  // 2. Brotli-compressed allowlisted venue positions response (twice for per-hour dedup!).
  const positionsPayload = JSON.stringify({
    positions: [{ symbol: 'BTC-PERP', size: '2.5', owner: PUBLIC_WALLET_ADDR }],
    debugLeak: `${s.bearerVal} ${s.hexKey0x} ${s.hexKeyBare} ifc_rt=${s.refreshCookieVal} CF_Authorization=${s.cfAuthVal}`,
  });
  const brBody = brotliCompressSync(Buffer.from(positionsPayload, 'utf8'));

  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_pos_1',
    method: 'GET',
    rawUrl: '/api/v1/venue/positions?owner=' + PUBLIC_WALLET_ADDR,
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: brBody,
    contentEncoding: 'br',
    ts: baseTs + 10,
    canaryContext,
  });

  // Identical body in same hour -> deduplicated to the exact same blob hash.
  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_pos_2',
    method: 'GET',
    rawUrl: '/api/v1/venue/positions?owner=' + PUBLIC_WALLET_ADDR,
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: brBody,
    contentEncoding: 'br',
    ts: baseTs + 20,
    canaryContext,
  });

  // 3. Gzip-compressed auth.refresh, embeddedWallet.status, /api/v1/together, and non-allowlisted /api/identity/trpc/auth.login.
  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_auth',
    method: 'POST',
    rawUrl: '/api/identity/trpc/auth.refresh',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: gzipSync(Buffer.from(JSON.stringify({ result: { data: { accessToken: s.jwt, userId: s.realUserId } } }))),
    contentEncoding: 'gzip',
    reqBodyBuffer: Buffer.from(JSON.stringify({ refreshToken: s.refreshCookieVal, password: s.userPwd })),
    ts: baseTs + 30,
    canaryContext,
  });

  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_wallet',
    method: 'GET',
    rawUrl: '/api/protocol/trpc/embeddedWallet.status',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: gzipSync(
      Buffer.from(
        JSON.stringify({
          result: { data: { wallet: { providerWalletId: 'w_1', address: PUBLIC_WALLET_ADDR, signerTicket: s.signerTicket } } },
        }),
      ),
    ),
    contentEncoding: 'gzip',
    ts: baseTs + 40,
    canaryContext,
  });

  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_together',
    method: 'GET',
    rawUrl: '/api/v1/together?ask=%2Fapi%2Fv1%2Fvenue%2Fpositions&ask=%2Fapi%2Fidentity%2Ftrpc%2Fauth.login',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: brotliCompressSync(
      Buffer.from(
        JSON.stringify({
          answers: [
            { status: 200, body: { positions: [{ symbol: 'ETH-USD', size: '3' }] } },
            { status: 200, body: { accessToken: s.jwt, password: s.userPwd } },
          ],
        }),
      ),
    ),
    contentEncoding: 'br',
    ts: baseTs + 50,
    canaryContext,
  });

  worker.storeHttpBody({
    sessionId: 'sess_e2e_01',
    actor,
    rid: 'rid_denied',
    method: 'POST',
    rawUrl: '/api/identity/trpc/auth.login',
    status: 401,
    ok: false,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ password: s.userPwd, cfAssertion: s.cfAssertVal })),
    reqBodyBuffer: Buffer.from(JSON.stringify({ email: s.realEmail, password: s.userPwd })),
    ts: baseTs + 60,
    canaryContext,
  });

  const flushed = await worker.flush();
  assert.equal(flushed.ok, true);
  assert.deepEqual(alarms, []);

  // Verify ZERO planted secret bytes exist in ANY file (raw or gunzipped) under dir!
  const allDisk = collectAllDiskText(dir);
  assert.ok(allDisk.length > 0);
  for (const { file, text } of allDisk) {
    for (const [name, val] of Object.entries(s)) {
      assert.equal(text.includes(val), false, `planted secret ${name} found in ${file}`);
    }
  }

  // Verify tape hydration joins server HTTP bodies by rid and per-hour dedup wrote only one blob for rid_pos_1 & rid_pos_2.
  const tape = store.loadSessionTape('sess_e2e_01');
  assert.ok(tape);
  assert.equal(tape.actor, actor);
  assert.equal(tape.httpByRid.rid_pos_1.bodyRef, tape.httpByRid.rid_pos_2.bodyRef);
  assert.equal(tape.httpByRid.rid_pos_1.body.positions[0].symbol, 'BTC-PERP');
  assert.equal(tape.httpByRid.rid_auth.body.authenticated, true);
  assert.equal(tape.httpByRid.rid_auth.body.tier, 'full');
  assert.equal(tape.httpByRid.rid_auth.body.trd, true);
  assert.equal(tape.httpByRid.rid_auth.reqBody, undefined);
  assert.equal(tape.httpByRid.rid_wallet.body.address, standInAddresses(store.getSalt(), PUBLIC_WALLET_ADDR));
  assert.equal('signerTicket' in tape.httpByRid.rid_wallet.body, false);
  assert.equal(tape.httpByRid.rid_together.body.answers[0].body.positions[0].symbol, 'ETH-USD');
  assert.equal(tape.httpByRid.rid_together.body.answers[1].omitted, true);
  assert.equal(tape.httpByRid.rid_denied.type, 'http_meta');
  assert.equal(tape.httpByRid.rid_denied.body, undefined);

  const clientFetch = tape.events.find((e) => e.type === 'fetch' && e.rid === 'rid_pos_1');
  assert.equal(clientFetch.body.positions[0].symbol, 'BTC-PERP');

  const sessions = store.listSessions({ actor });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].servedCommit, 'c74569b916');
  assert.equal(sessions[0].faults, 2); // 1 error event + 1 ok:false http_meta

  // Bounded decompression rejects oversized compressed bombs without throwing.
  const bomb = brotliCompressSync(Buffer.alloc(MAX_DECOMPRESSED_BYTES + 65_536, 0x41));
  const bombRes = decompressBounded(bomb, 'br');
  assert.equal(bombRes.ok, false);
  assert.equal(bombRes.reason, 'decompressed_body_too_large');
});

// Catches: pre-write leak canary failing to block writes, trigger onAlarm, or trip circuit breaker on raw secret leakage (project-state#5648).
test('canary circuit breaker writes zero bytes, triggers onAlarm, and halts subsequent writes', (t) => {
  const dir = makeTempDir(t);
  const s = buildPlantedSecrets();
  const alarms = [];
  // Simulate a broken scrubber to prove the pre-write canary blocks disk writes independently.
  const store = new RewindStore({
    dir,
    onAlarm: (alarm) => alarms.push(alarm),
    eventScrubber: (ev) => ev,
  });
  const actor = actorHash(Buffer.alloc(32, 0x07), s.viewerSlug);

  const tripped = store.appendEvents({
    sessionId: 'sess_canary_1',
    actor,
    events: [{ type: 'note', text: `raw leak ${s.jwt}`, signerTicket: s.signerTicket }],
    canaryContext: { viewerEmail: s.realEmail, viewerToken: s.viewerSlug },
  });

  assert.equal(tripped.written, 0);
  assert.equal(tripped.tripped, true);
  assert.equal(store.tripped, true);
  assert.equal(alarms.length, 1);
  assert.equal(alarms[0].kind, 'leak_canary_tripped');
  assert.ok(alarms[0].categories.includes('jwt'));
  assert.equal(JSON.stringify(alarms).includes(s.jwt), false, 'alarm must never include the secret value');
  assert.equal(JSON.stringify(alarms).includes(s.signerTicket), false, 'alarm must never include the secret value');

  // Verify ZERO bytes/files were created in the rewind directory when canary tripped.
  assert.deepEqual(fs.readdirSync(dir), []);

  // Even a completely clean subsequent write is refused until explicit reset.
  const after = store.appendEvents({
    sessionId: 'sess_canary_2',
    actor,
    events: [{ type: 'nav', route: '/markets' }],
  });
  assert.equal(after.written, 0);
  assert.equal(after.tripped, true);
  assert.deepEqual(fs.readdirSync(dir), []);

  // Also prove findSecretLeaks flags viewerEmail, viewerToken slug, and testAddress without returning secret values.
  const leaks = findSecretLeaks(`saw ${s.viewerSlug} and ${s.encodedEmail}`, {
    viewerEmail: s.realEmail,
    viewerToken: s.viewerSlug,
    testAddresses: [s.testEmail],
  });
  assert.ok(leaks.includes('viewer_token'));
  assert.ok(leaks.includes('viewer_email'));
  assert.throws(() => assertZeroLeaks(s.jwt), /rewind secret leak detected: jwt/);
});

// Catches: retention pruning leaving expired hourly folders/blobs/artifacts past 7 days or deleting folders at 6d 23h (project-state#5648).
test('pruneExpired deletes hourly folders and artifacts older than 7 days while preserving 6d 23h folders and enforcing maxBytes', (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir });
  const actor = actorHash(store.getSalt(), 'tester-retention');
  const now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const HOUR_MS = 60 * 60 * 1000;

  // Expired: hour ending at now - 7d (started 7d + 1h ago).
  const expiredTs = now - RETENTION_MS - HOUR_MS;
  // Surviving boundary: started 6d 23h ago (hour ends 6d 22h ago).
  const surviveTs = now - RETENTION_MS + HOUR_MS;
  const freshTs = now - 2 * HOUR_MS;

  for (const [sid, ts] of [
    ['sess_old', expiredTs],
    ['sess_keep', surviveTs],
    ['sess_fresh', freshTs],
  ]) {
    store.storeHttpBody({
      sessionId: sid,
      actor,
      rid: `rid_${sid}`,
      method: 'GET',
      rawUrl: '/api/v1/venue/markets',
      status: 200,
      ok: true,
      contentType: 'application/json',
      rawBodyBuffer: Buffer.from(JSON.stringify({ markets: [{ symbol: 'BTC-PERP', tag: sid }] })),
      ts,
    });
  }

  // Create expired and fresh files under artifacts/ and tests/.
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  const oldArtifact = path.join(dir, 'artifacts', 'old.png');
  const freshArtifact = path.join(dir, 'artifacts', 'fresh.png');
  const oldTest = path.join(dir, 'tests', 'old.spec.mjs');
  fs.writeFileSync(oldArtifact, 'old');
  fs.writeFileSync(freshArtifact, 'fresh');
  fs.writeFileSync(oldTest, 'old');
  const oldSec = (now - RETENTION_MS - 1000) / 1000;
  const freshSec = (now - 1000) / 1000;
  fs.utimesSync(oldArtifact, oldSec, oldSec);
  fs.utimesSync(oldTest, oldSec, oldSec);
  fs.utimesSync(freshArtifact, freshSec, freshSec);

  const pruned = pruneExpired(dir, { now, retentionMs: RETENTION_MS });
  assert.deepEqual(pruned.deletedHours, [hourKeyOf(expiredTs)]);
  assert.deepEqual(pruned.deletedArtifacts, ['old.png']);
  assert.deepEqual(pruned.deletedTests, ['old.spec.mjs']);

  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(expiredTs))), false);
  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(surviveTs))), true, '6d 23h folder must survive');
  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(freshTs))), true);
  assert.equal(fs.existsSync(freshArtifact), true);

  // Enforcing a tight maxBytes cap deletes oldest remaining hourly folder first.
  const capped = pruneExpired(dir, { now, retentionMs: RETENTION_MS, maxBytes: 1 });
  assert.ok(capped.deletedHours.includes(hourKeyOf(surviveTs)));
});

// Catches: every recorded visit gone within minutes, because the size rule counted the files the kept builds share once per
// build and could only delete recordings (#19191).
test('kept builds count their shared files once, and an unused one goes before any recording', (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir });
  const now = Date.UTC(2026, 11, 27, 1);
  const shared = path.join(makeTempDir(t), 'app.js');
  fs.writeFileSync(shared, 'x'.repeat(50_000));
  const build = (sha, minutesAgo) => {
    const at = path.join(dir, 'builds', sha);
    fs.mkdirSync(at, { recursive: true });
    fs.linkSync(shared, path.join(at, 'app.js'));
    fs.writeFileSync(path.join(at, 'own.js'), 'y'.repeat(1_000));
    fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ sha, archivedAt: new Date(now - minutesAgo * 60_000).toISOString() }));
  };
  const [recorded, unused, justLeft, served] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc', 'dddddddddddd'];
  build(recorded, 300);
  build(unused, 200);
  build(justLeft, 20);
  build(served, 10);
  const ts = now - 3 * 60 * 60 * 1000;
  store.appendEvents({
    sessionId: 'sess_kept',
    actor: actorHash(store.getSalt(), 'tester-kept'),
    ts,
    header: { servedCommit: recorded, route: '/desk' },
    events: [{ kind: 'ui.press', ts }],
  });
  const builds = () => fs.readdirSync(path.join(dir, 'builds')).sort();

  const roomy = pruneExpired(dir, { now, maxBytes: 60_000 });
  assert.deepEqual([roomy.deletedHours, roomy.deletedBuilds], [[], []], 'four builds share one file of 50 kB');
  const tight = pruneExpired(dir, { now, maxBytes: roomy.totalBytes - 1 });
  assert.deepEqual([tight.deletedHours, tight.deletedBuilds], [[], [unused]]);
  assert.deepEqual(builds(), [recorded, justLeft, served]);
  // The recording goes last, and the build it needed goes with it.
  const least = pruneExpired(dir, { now, maxBytes: tight.totalBytes - 1_100 });
  assert.deepEqual([least.deletedHours, least.deletedBuilds], [[hourKeyOf(ts)], [recorded]]);
  assert.deepEqual(builds(), [justLeft, served]);
});

// Catches: viewer revocation leaving behind a revoked viewer's tapes/blobs or deleting another viewer's tapes (project-state#5648).
test('deleteActorTapes purges a revoked viewer completely while keeping another viewer intact', (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir });
  const actorA = actorHash(store.getSalt(), 'viewer-revoked-a');
  const actorB = actorHash(store.getSalt(), 'viewer-kept-b');
  const ts = Date.UTC(2026, 11, 25, 11, 15, 0);

  store.appendEvents({ sessionId: 'sess_a1', actor: actorA, ts, events: [{ type: 'nav', route: '/markets' }] });
  store.storeHttpBody({
    sessionId: 'sess_a1',
    actor: actorA,
    rid: 'r_a',
    rawUrl: '/api/v1/venue/positions',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ positions: [{ symbol: 'BTC-PERP', size: '99' }] })),
    ts,
  });

  store.appendEvents({ sessionId: 'sess_b1', actor: actorB, ts, events: [{ type: 'nav', route: '/trade' }] });
  store.storeHttpBody({
    sessionId: 'sess_b1',
    actor: actorB,
    rid: 'r_b',
    rawUrl: '/api/v1/venue/positions',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ positions: [{ symbol: 'ETH-USD', size: '4' }] })),
    ts,
  });

  const res = deleteActorTapes(dir, actorA);
  assert.equal(res.deletedSessions, 1);
  assert.equal(res.deletedBlobs, 1);
  assert.equal(store.loadSessionTape('sess_a1'), null);
  assert.deepEqual(store.listSessions({ actor: actorA }), []);

  const keptTape = store.loadSessionTape('sess_b1');
  assert.ok(keptTape);
  assert.equal(keptTape.httpByRid.r_b.body.positions[0].symbol, 'ETH-USD');
  assert.equal(store.listSessions({ actor: actorB }).length, 1);
});

// Catches: play-money/beta gate opening on production, real-money mode, missing test banner, tour/try/service-walker, or tests touching live rewind dir (project-state#5648).
test('isRewindAllowed is fail-closed and refuseLiveFilesUnderTest blocks live ~/.intafaced/beta/rewind', () => {
  const goodHtml = '<html><body><div data-money-mode="test"></div></body></html>';
  const good = {
    env: { APP_ENV: 'beta', INTAFACED_MONEY_MODE: 'test' },
    html: goodHtml,
    isTry: false,
    isTour: false,
    isServiceWalker: false,
    hasViewer: true,
    disabled: false,
  };

  assert.equal(isRewindAllowed(good), true);
  assert.equal(isRewindAllowed(), false);
  assert.equal(isRewindAllowed({ ...good, env: { ...good.env, APP_ENV: 'production' } }), false);
  assert.equal(isRewindAllowed({ ...good, env: { ...good.env, INTAFACED_MONEY_MODE: 'real' } }), false);
  assert.equal(isRewindAllowed({ ...good, env: { ...good.env, BETA_REWIND: 'off' } }), false);
  assert.equal(isRewindAllowed({ ...good, html: '<html><body>real app</body></html>' }), false);
  assert.equal(isRewindAllowed({ ...good, isTry: true }), false);
  assert.equal(isRewindAllowed({ ...good, isTour: true }), false);
  assert.equal(isRewindAllowed({ ...good, isServiceWalker: true }), false);
  assert.equal(isRewindAllowed({ ...good, hasViewer: false }), false);
  assert.equal(isRewindAllowed({ ...good, disabled: true }), false);

  assert.throws(() => refuseLiveFilesUnderTest(LIVE_REWIND_DIR), /touch live beta files/);
});

// Catches: a decimal or repeated JSON field bypassing redaction, or an unrelated hash being excused as a body reference (project-state#5648).
test('repeated fields and short amounts still use the current viewer and exact reference allowlist', () => {
  const canaryContext = { viewerToken: '987654' };
  const rows = [
    { price: '987654.25', memo: 'a%2540b%2Ecd' },
    { price: '94200.00', memo: 'a@b.cd' },
  ];
  const clean = scrubDeep(rows, { canaryContext });
  assert.equal(clean[0].price, REDACTED + '.25');
  assert.equal(clean[1].price, '94200.00');
  assert.ok(clean.every((row) => row.memo === REDACTED));
  canaryContext.viewerToken = '94200';
  assert.equal(scrubDeep(rows, { canaryContext })[1].price, REDACTED + '.00');
  assert.ok(findSecretLeaks(JSON.stringify(rows)).includes('email'));
  const ref = randomBytes(32).toString('hex');
  const context = { allowedBodyRefs: [ref] };
  assert.deepEqual(findSecretLeaks({ bodyRef: ref, reqBodyRef: ref }, context), []);
  assert.ok(findSecretLeaks({ bodyRef: ref, note: ref }, context).includes('hex_64_secret'));
  assert.ok(findSecretLeaks({ bodyRef: randomBytes(32).toString('hex') }, context).includes('hex_64_secret'));
  assert.ok(findSecretLeaks({ password: 'quoted "field"' }).includes('sensitive_field_value'));
  assert.equal(scrubString('1'.repeat(64)), REDACTED);
});

// Catches: a worker batch losing actions, crossing an expiry boundary, or failing to drain on shutdown (project-state#5648).
test('worker combines checked events with existing gzip members and closes across hours', async (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir });
  const ts = Date.UTC(2026, 11, 25, 11, 59, 59);
  const actor = actorHash(store.getSalt(), 'batch');
  const sessionId = 'sess_batch';
  const base = { ts, actor, sessionId };
  store.appendEvents({ ...base, header: { servedCommit: 'abcdef1', route: '/trade' } });
  const worker = createRewindWorker({ dir });
  t.after(() => worker.close());
  for (let seq = 0; seq < 16; seq++) {
    assert.ok(worker.appendEvents({ ...base, events: [{ type: 'nav', seq, route: '/markets' }] }));
  }
  assert.ok(worker.storeHttpBody({ ...base, rid: 'r1', rawUrl: '/api/v1/venue/positions', rawBodyBuffer: Buffer.from('[]'), status: 503 }));
  assert.ok(worker.appendEvents({ ...base, ts: ts + 1000, events: [{ type: 'error' }] }));
  assert.ok(worker.appendEvents({ ...base, ts: ts + 1001, events: [{ type: 'nav', route: '/home' }] }));
  await worker.close();
  const rows = fs
    .readFileSync(path.join(dir, hourKeyOf(ts), 'index.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].events, 17);
  assert.equal(rows[1].lastRoute, '/markets');
  const tape = store.loadSessionTape(sessionId);
  assert.deepEqual(
    tape.events.filter((event) => event.seq !== undefined).map((event) => event.seq),
    Array.from({ length: 16 }, (_, i) => i),
  );
  assert.deepEqual(tape.httpByRid.r1.body, []);
  const [summary] = store.listSessions();
  assert.equal(summary.events, 20);
  assert.equal(summary.faults, 2);
  assert.equal(summary.lastRoute, '/home');
  assert.equal(summary.servedCommit, 'abcdef1');
  assert.equal(summary.endMs, ts + 1001);
  pruneExpired(dir, { now: ts + 1000 + RETENTION_MS });
  assert.equal(store.loadSessionTape(sessionId).events.length, 2);
});

// Catches: batched quote replies losing their exact amounts, bypassing scrubbing,
// or allocating an extra file per tick even when prices differ by a single digit.
test('short checked replies round trip beside large shared bodies', (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir, batchWrites: true });
  const actor = actorHash(store.getSalt(), 'fixture');
  const sessionId = 'sess_quotes';
  const ts = Date.UTC(2026, 11, 25, 11);
  const base = { sessionId, actor, ts, rawUrl: '/api/v1/venue/tickers', status: 200 };
  const secret = randomBytes(12).toString('hex');
  const body = (rid, bid) => store.storeHttpBody({ ...base, rid, rawBodyBuffer: Buffer.from(JSON.stringify({ bid, password: secret })) });
  body('first', '100.000000001');
  body('last', '100.000000002');
  const many = Array.from({ length: 900 }, () => '22.123');
  body('large', many);
  body('repeat', many);
  store.flushPending();
  const tape = store.loadSessionTape(sessionId);
  assert.equal(tape.blobsCount, 1);
  assert.equal(tape.httpByRid.first.body.bid, '100.000000001');
  assert.equal(tape.httpByRid.last.body.bid, '100.000000002');
  assert.deepEqual(tape.httpByRid.large.body.bid, many);
  assert.equal(tape.httpByRid.large.bodyRef, tape.httpByRid.repeat.bodyRef);
  assert.equal(JSON.stringify(tape).includes(secret), false);
  assert.equal(tape.httpByRid.last.body.password, REDACTED);
});

// Catches: delayed writes re-creating a purged recording or writing anything after a leak alarm (project-state#5648).
test('a purge or a canary trip discards pending tape and body writes', (t) => {
  const dir = makeTempDir(t);
  const store = new RewindStore({ dir, batchWrites: true, eventScrubber: (event) => event });
  const ts = Date.UTC(2026, 11, 25, 14);
  const actor = actorHash(store.getSalt(), 'purge');
  const base = { ts, actor, sessionId: 'sess_purge' };
  const append = () => store.appendEvents({ ...base, events: [{ type: 'nav' }] });
  const body = () => store.storeHttpBody({ ...base, rawUrl: '/api/v1/venue/positions', rawBodyBuffer: Buffer.from('[]') });
  append();
  body();
  assert.equal(store.hasPending, true);
  deleteActorTapes(dir, actor);
  store.flushPending();
  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(ts))), false);

  append();
  body();
  const before = collectAllDiskText(dir);
  assert.equal(store.appendEvents({ ...base, events: [{ type: 'note', password: 'blocked' }] }).tripped, true);
  store.flushPending();
  assert.deepEqual(collectAllDiskText(dir), before);
});
