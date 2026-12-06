// Proves, without starting or touching anything: the option-B stand-ins refuse outside the local test
// stack, every record they build carries the `local-test:` marker and the LOCAL TEST label, and the
// hashes match what the services compute. Run: node tooling/scripts/local-test-gates.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';
import {
  GuardError,
  MARKERS,
  assertLocalTarget,
  bookProposal,
  buildLifecyclePublication,
  identityPayloadHash,
  kycApproveProposal,
  lifecycleIsFresh,
  makeContext,
  matchingPayloadHash,
  bankPayloadHash,
  copyCursorRewindSql,
  copyRewindRows,
  fraudListingFields,
  SET_FRAUD_LISTING_ACTION,
  TEST_FRAUD_LIST,
  founderSignIns,
  founderSession,
  tradeAudit,
  termsProposal,
  TEST_TRANSFER_TERMS,
  TEST_ASSET_ROWS,
  TEST_RETIRED_ASSET_ROW,
  TEST_DEPOSIT_NETWORKS,
  TEST_DEPOSIT_TERMS,
  TEST_UNSUPPORTED_DEPOSIT,
  TEST_HALTED_DEPOSIT,
  TEST_WITHDRAWAL_LIMITS,
  TEST_CUSTODY_POLICY_RULES,
  TEST_CUSTODY_CONFIG_QUORUM,
  networkRowMatches,
  payProposal,
  assetEditProposal,
  assetRowMatches,
  needsFullTier,
  openProposal,
  lifecycleMarkets,
  openableMarkets,
  operatorIdentity,
  refusalText,
  CHART_DATA_CLASS_ACTION,
  TEST_CHART_COUNTS,
  TEST_CHART_DATA_CLASSES,
  chartDataClassPayloadHash,
  chartDataClassProposal,
  nextTotpStep,
  operatorLogin,
  stepAfterRefusal,
  founderStepRefused,
  TOTP_SKEW_STEPS,
  EDGE_AUTHORITY_CACHE_MAX_MS,
  POSTING_FREEZE_REASON,
  postingFreezePlan,
  postingFreezeProposal,
  ADMIN_SESSION_COOKIE,
  scopesWithout,
  sealConsoleSession,
  stackFounderScopes,
  isCancelOf,
  TRADE_CANCELS,
  gatesUsage,
  personToken,
  PERSON_TEST_PARTNER_SCOPES,
} from './local-test-gates.mjs';
import { FOUNDER_STEPS_NAME, FOUNDER_VAULT_NAME, draftFounderVault } from './local-test-founders.mjs';
import { TEST_SPOT_LISTINGS, UNQUOTED_TEST_SPOT, UNTRADED_TEST_SPOT, localTestDatabaseUrl } from './seed-spot-test-listing.mjs';
import { TEST_KYB_ENTITY_TYPES, TEST_KYB_UPLOAD_RULES } from './seed-pay-kyb-test-requirements.mjs';
import { DEFAULT_SYMBOLS, TEST_PRICES } from './local-test-market.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, 'local-test-gates.mjs');
const run = (home, args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });

// The services' own code, run from its TypeScript source, so each agreement below is checked by calling the code that
// decides it on the same input. Every @intafaced package resolves to the src/ file its package.json maps to dist/, so
// nothing needs a build (the Doctrine gates job runs this file unbuilt), and `server-only` resolves as Next's server
// build resolves it.
const root = resolve(here, '..', '..');
const sourcePaths = {
  '@/*': [join(root, 'apps', 'admin', 'src', '*')],
  'server-only': [join(root, 'apps', 'admin', 'node_modules', 'server-only', 'empty.js')],
};
for (const dir of readdirSync(join(root, 'packages'))) {
  const manifest = join(root, 'packages', dir, 'package.json');
  if (!existsSync(manifest)) continue;
  const { name, exports = {} } = JSON.parse(readFileSync(manifest, 'utf8'));
  for (const [key, to] of Object.entries(exports)) {
    const target = typeof to === 'string' ? to : to?.default;
    if (!target) continue;
    sourcePaths[name + key.slice(1)] = [join(root, 'packages', dir, target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'))];
  }
}
const sourceDir = mkdtempSync(join(tmpdir(), 'local-test-gates-source-'));
writeFileSync(join(sourceDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { paths: sourcePaths } }));
const source = register({ namespace: 'local-test-gates', tsconfig: join(sourceDir, 'tsconfig.json') });
const load = (rel) => source.import(pathToFileURL(join(root, rel)).href, import.meta.url);
const boundTo = (p) => ({
  payloadHash: p.payloadHash,
  targetService: p.targetService,
  targetId: p.targetId,
  expectedVersion: p.expectedVersion,
});
const askedOf = (request) => ({
  payloadHash: request?.payloadHash,
  targetService: request?.targetService,
  targetId: request?.targetId,
  expectedVersion: request?.expectedVersion,
});
const tokenConfig = {
  secret: 'local-test-gates-token-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const { issueAccessToken, verifyAccessToken } = await load('packages/auth/src/index.ts');
const operatorToken = async (userId, scopes) =>
  (await issueAccessToken({ userId, sessionId: '44444444-4444-4444-8444-444444444444', scopes, tier: 'none', mfa: true }, tokenConfig))
    .token;

const home = mkdtempSync(join(tmpdir(), 'local-test-gates-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
const ports = { edge: 14500, ledger: 14501, identity: 14502, trade: 14504, matching: 14505, customer: 3210 };
const marker = (extra = {}) => JSON.stringify({ kind: 'intafaced-local-test-stack', ports, ...extra });
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof GuardError && re.test(e.message));
// The guards read the stack's folder from LOCAL_STACK_STATE when it is set (a cloud container sets it), which would
// point them at the real stack instead of this test's empty home. These checks are about that home only.
const shellState = process.env.LOCAL_STACK_STATE;
delete process.env.LOCAL_STACK_STATE;
try {
  // Guard 1: no state directory, no marker, wrong marker, unreadable marker.
  refuses(() => assertLocalTarget({ home }), /state directory .* not found/);
  mkdirSync(state, { recursive: true });
  refuses(() => assertLocalTarget({ home }), /marker .* not found/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports }));
  refuses(() => assertLocalTarget({ home }), /not a local test stack marker/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), '{not json');
  refuses(() => assertLocalTarget({ home }), /unreadable/);

  // Guard 2: a marker that does not list every port the gates talk to.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 14500 } }));
  refuses(() => assertLocalTarget({ home }), /does not list ports for ledger, identity, trade, matching/);

  // Guard 3: the good marker passes; any foreign host, scheme or port is refused.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), marker());
  assert.ok(assertLocalTarget({ home }).marker);
  refuses(() => assertLocalTarget({ home, urls: ['http://example.com:14500'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://10.0.0.5:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['https://127.0.0.1:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://127.0.0.1:9999'] }), /not a port of the local test stack/);

  // Guard 4: makeContext refuses with no marker, before any secret or network read.
  const empty = mkdtempSync(join(tmpdir(), 'local-test-gates-empty-'));
  await assert.rejects(
    () => makeContext({ home: empty }),
    (e) => e instanceof GuardError,
  );
  rmSync(empty, { recursive: true, force: true });

  // Guard 5: every CLI command refuses (exit 1) with no marker.
  const nothing = mkdtempSync(join(tmpdir(), 'local-test-gates-none-'));
  for (const cmd of ['apply', 'operators', 'lifecycle', 'open', 'verify', 'status', ['posting-freeze', 'on'], ['posting-freeze', 'off']]) {
    const r = run(nothing, [cmd].flat());
    assert.equal(r.status, 1, `${cmd}: ${r.stderr}`);
    assert.match(r.stderr, /refusing: state directory .* not found/);
  }
  rmSync(nothing, { recursive: true, force: true });
} finally {
  rmSync(home, { recursive: true, force: true });
  if (shellState !== undefined) process.env.LOCAL_STACK_STATE = shellState;
}
console.log('local-test-gates: guard checks passed');

// Markers: a production check can match these exact strings.
assert.equal(MARKERS.idPrefix, 'local-test:');
assert.match(MARKERS.label, /^LOCAL TEST — not a real approval$/);
assert.match(MARKERS.lifecycleLabel, /LOCAL TEST — not an owner or legal approval/);

// The lifecycle publication: every id-like field carries the marker, every label says LOCAL TEST.
const now = new Date('2026-10-13T10:00:00.000Z');
const pub = buildLifecyclePublication({ marketId: 'm-1', now });
assert.equal(pub.marketId, 'm-1');
assert.equal(pub.causalPredecessorId, null);
for (const v of [
  pub.idempotencyKey,
  pub.authoritySubject,
  pub.authorityScope.replace('market:m-1:', ''),
  pub.ruleVersion,
  pub.instrumentVersion,
  pub.authority.actorId,
  pub.authority.legalOwnerId,
  pub.authority.accountId,
  pub.authority.subAccountId,
  pub.authority.sessionId,
  pub.authority.grantId,
  pub.authority.grantVersion,
  pub.dossier.dossierId,
  pub.dossier.ruleVersion,
  pub.dossier.instrumentVersion,
  ...pub.dossier.approvalRefs,
]) {
  assert.ok(String(v).startsWith(MARKERS.idPrefix), `not marked: ${v}`);
}
assert.equal(pub.authoritySubject, pub.authority.actorId, 'schema: authoritySubject must equal authority.actorId');
assert.ok(pub.authorityScope.startsWith('market:m-1:'), 'schema: scope must be market-bound');
assert.equal(pub.authority.decision, 'AUTHORIZED');
assert.equal(pub.authority.origin, 'OPERATOR');
assert.ok(pub.authority.sessionId, 'OPERATOR origin needs a session id');
const families = Object.keys(pub.dossier).filter((k) => pub.dossier[k]?.status);
assert.equal(families.length, 10, 'all ten admission families present');
for (const f of families) {
  assert.equal(pub.dossier[f].status, 'READY');
  for (const ref of pub.dossier[f].evidenceRefs) assert.ok(ref.startsWith(MARKERS.idPrefix) && ref.includes('LOCAL TEST'), ref);
}
assert.ok(pub.dossier.approvalRefs.every((r) => r.includes('LOCAL TEST — not an owner or legal approval')));
// Timestamps obey the service's own rules (services/svc-trade/src/market-lifecycle.ts schema).
assert.ok(Date.parse(pub.effectiveAt) <= Date.parse(pub.observedAt));
assert.ok(Date.parse(pub.dossier.approvedAt) <= Date.parse(pub.observedAt));
assert.ok(Date.parse(pub.expiresAt) > Date.parse(pub.observedAt));
// A follow-on publication names its predecessor.
assert.equal(buildLifecyclePublication({ marketId: 'm-1', now, causalPredecessorId: 'e-1' }).causalPredecessorId, 'e-1');
assert.throws(() => buildLifecyclePublication({ marketId: ' ' }), /marketId required/);

// Freshness: ours, authorised, more than a week left.
assert.equal(lifecycleIsFresh(pub, new Date('2026-10-14T10:00:00.000Z')), true);
assert.equal(lifecycleIsFresh(pub, new Date('2026-11-10T10:00:00.000Z')), false, 'under a week left renews');
assert.equal(lifecycleIsFresh({ ...pub, authoritySubject: 'someone-else' }, now), false, 'never adopts a publication that is not ours');
assert.equal(lifecycleIsFresh(null, now), false);

// Hashes equal what the services compute: each service's own hash function, on the same input.
const { createHash } = await import('node:crypto');
const sha = (o) => `sha256:${createHash('sha256').update(JSON.stringify(o)).digest('hex')}`;
assert.equal(matchingPayloadHash('matching.open', { marketId: 'm-1' }), sha({ actionType: 'matching.open', marketId: 'm-1' }));
assert.equal(identityPayloadHash('kyc.approve', { recordId: 'r-1' }), sha({ targetId: 'kyc.approve', recordId: 'r-1' }));
const { identityActionPayloadHash } = await load('services/svc-identity/src/auth/privileged-dual-control.ts');
// svc-matching is Rust: its hash recipe is pinned here and in crates/svc-matching/tests/venue_doors.rs
// (approval_the_book_doors_ask_for_exactly_the_local_stacks_book_proposal), on the same vectors.
for (const [action, fields, hash] of [
  ['matching.open', { marketId: 'm-1' }, 'sha256:d1b8734fa80d08dc49bab77a4e6cbd60aa49dcda1ead127042023eafdbcf214d'],
  ['matching.halt', { marketId: 'BTC-USDT' }, 'sha256:bc67143d044abfa4bd00f20d3a104b688fd1997b078b8ec48f092da08e88328d'],
  ['matching.resume_all', {}, 'sha256:c39d8a688d3a5879de3a9aee8fd0de2bc9c4f373979fb32b36bae01493314b77'],
]) {
  assert.equal(matchingPayloadHash(action, fields), hash, `${action}: matching's hash recipe changed; update matchingPayloadHash`);
}
for (const [target, fields] of [
  ['kyc.approve', { recordId: 'r-1' }],
  ['kyc.reject', { recordId: 'r-2', reasonCode: 'document_unreadable' }],
  ['identity.freeze', {}],
]) {
  assert.equal(
    identityPayloadHash(target, fields),
    identityActionPayloadHash(target, fields),
    `${target}: identity's hash recipe changed; update identityPayloadHash`,
  );
}

// Proposals target exactly what the services consume: each door is called and must ask to consume this tool's proposal.
const open = openProposal('m-1');
assert.deepEqual(
  [open.actionType, open.targetService, open.targetId, open.expectedVersion, open.policyVersion],
  ['matching.open', 'svc-matching', 'open:m-1', '1', 'local-test:v1'],
);
const kyc = kycApproveProposal('r-1');
assert.deepEqual(
  [kyc.actionType, kyc.targetService, kyc.targetId, kyc.expectedVersion],
  ['kyc.approve', 'svc-identity', 'kyc.approve', '1'],
);
// Halt and resume use the same recipe as open, one action word apart.
for (const action of ['halt', 'resume']) {
  const p = bookProposal(action, 'm-1');
  assert.deepEqual([p.actionType, p.targetId], [`matching.${action}`, `${action}:m-1`]);
  assert.equal(p.payloadHash, matchingPayloadHash(`matching.${action}`, { marketId: 'm-1' }));
}
assert.throws(() => bookProposal('delete', 'm-1'));
// svc-matching's book doors (POST /markets/:id/open|halt|resume, as svc-trade calls them) ask for exactly the proposal:
// pinned here, and crates/svc-matching/tests/venue_doors.rs drives the Rust doors and requires these same fields.
for (const [action, hash] of [
  ['open', 'sha256:d1b8734fa80d08dc49bab77a4e6cbd60aa49dcda1ead127042023eafdbcf214d'],
  ['halt', 'sha256:dacc3af5283c2cd7b6113459bb586e4d97f1a5af58473beda1ca8b0c65225110'],
  ['resume', 'sha256:645fb6b2f169c96df7475dc651500fc7d36597a58acd4b9dcceb2004d723ec57'],
]) {
  const p = bookProposal(action, 'm-1');
  assert.deepEqual(
    [p.targetService, p.targetId, p.expectedVersion, p.payloadHash],
    ['svc-matching', `${action}:m-1`, '1', hash],
    `matching ${action} recipe changed; update bookProposal`,
  );
}
// svc-identity's kyc.approve asks for exactly kycApproveProposal for that record.
{
  const { createIdentityRouter } = await load('services/svc-identity/src/router.ts');
  const record = '33333333-3333-4333-8333-333333333333';
  const operator = '22222222-2222-4222-8222-222222222222';
  const subject = '11111111-1111-4111-8111-111111111111';
  const asked = [];
  const actionApprovals = {
    consume: async (_service, request) => {
      asked.push(request);
      throw new Error('LOCAL TEST: recorded, not consumed');
    },
  };
  const auth = new Proxy({}, { get: (_, key) => (key === 'getKycRecord' ? async () => ({ id: record, userId: subject }) : undefined) });
  const principal = await verifyAccessToken(await operatorToken(operator, ['admin:compliance']), tokenConfig);
  const api = createIdentityRouter(auth, {}, { actionApprovals }).createCaller({
    principal,
    service: null,
    region: 'DE',
    requestId: 'req-1',
  });
  await assert.rejects(api.kyc.approve({ recordId: record, approvalId: 'appr-1', operationId: 'op-1' }));
  assert.equal(asked.length, 1, 'kyc.approve never asked to consume an approval');
  assert.deepEqual(askedOf(asked[0]), boundTo(kycApproveProposal(record)), 'kyc.approve recipe changed; update kycApproveProposal');
}

// Bank ops: fields sorted by key, the hash svc-bank's own bankActionPayloadHash computes.
assert.equal(
  bankPayloadHash('bank.ops.publishTransferTerms', { fee: '0', assetId: 'USDT' }),
  sha({ actionType: 'bank.ops.publishTransferTerms', fields: { assetId: 'USDT', fee: '0' } }),
);
// What svc-bank (crates/svc-bank) binds an ops approval to, as its own test writes and holds it
// (crates/svc-bank/tests/ops_approval_golden.rs).
const bankBinds = JSON.parse(readFileSync(join(root, 'crates/svc-bank/tests/fixtures/ops-approval.golden.json'), 'utf8'));
for (const v of bankBinds.hashes) {
  assert.equal(bankPayloadHash(v.actionType, v.fields), v.payloadHash, 'bank hash recipe changed; update bankPayloadHash');
}
const bankBound = (actionType, payloadHash) => ({
  payloadHash,
  targetService: bankBinds.consume.targetService,
  targetId: actionType,
  expectedVersion: bankBinds.consume.expectedVersion,
});
const terms = termsProposal(TEST_TRANSFER_TERMS[0]);
assert.deepEqual(
  [terms.actionType, terms.targetService, terms.targetId, terms.expectedVersion, terms.policyVersion],
  ['bank.ops.publishTransferTerms', 'svc-bank', 'bank.ops.publishTransferTerms', '1', 'local-test:v1'],
);
// svc-bank's publish door binds its action and the fields it normalises from the figures; each TEST row's proposal is
// exactly what it asks to consume.
assert.deepEqual(
  bankBinds.transferTerms.map((t) => t.input),
  TEST_TRANSFER_TERMS.map((t) => ({ assetId: t.assetId, perTransferLimit: t.perTransferLimit, dailyLimit: t.dailyLimit, fee: t.fee })),
  'the TEST transfer terms changed; update crates/svc-bank/tests/ops_approval_golden.rs and rewrite its golden',
);
for (const [i, t] of TEST_TRANSFER_TERMS.entries()) {
  const bound = bankBinds.transferTerms[i];
  assert.equal(terms.actionType, bound.actionType, 'terms action renamed; update termsProposal');
  assert.deepEqual(
    bankBound(bound.actionType, bound.payloadHash),
    boundTo(termsProposal(t)),
    `${t.assetId}: the terms proposal is not what svc-bank consumes`,
  );
}
// The TEST figures are canonical decimals, so the hash the stack signs is the one svc-bank recomputes.
for (const t of TEST_TRANSFER_TERMS)
  for (const v of [t.perTransferLimit, t.dailyLimit, t.fee]) assert.match(v, /^(0|[1-9]\d*)(\.\d*[1-9])?$/, `${t.assetId} ${v}`);

// The TEST fraud list (W-withdraw-03): the approval is bound to the fields svc-bank normalises (lower-case EVM address, `*` or a
// lower-case network, the next revision, the reason), so the hash the stack signs is the one svc-bank recomputes.
assert.deepEqual(
  bankBinds.fraudList.slice(2).map((f) => f.input),
  TEST_FRAUD_LIST.map((listed) => ({ ...listed, listed: true, expectedRevision: 0 })),
  'the TEST fraud list changed; update crates/svc-bank/tests/ops_approval_golden.rs and rewrite its golden',
);
for (const bound of bankBinds.fraudList) {
  assert.equal(SET_FRAUD_LISTING_ACTION, bound.actionType, 'fraud listing action renamed; update the stack');
  assert.deepEqual(fraudListingFields(bound.input), bound.fields, 'fraud listing approval fields changed; update fraudListingFields');
  assert.equal(bankPayloadHash(SET_FRAUD_LISTING_ACTION, fraudListingFields(bound.input)), bound.payloadHash);
}
assert.deepEqual(
  fraudListingFields({
    network: '*',
    address: '0x7E5700000000000000000000000000000000FA1D',
    listed: true,
    expectedRevision: 0,
    reason: ' LOCAL TEST: x ',
  }),
  { network: '*', address: '0x7e5700000000000000000000000000000000fa1d', listed: 'true', revision: '1', reason: 'LOCAL TEST: x' },
);
assert.deepEqual(fraudListingFields({ network: 'Base', address: 'bc1Qx', listed: false, expectedRevision: 2, reason: 'LOCAL TEST: y' }), {
  network: 'base',
  address: 'bc1Qx',
  listed: 'false',
  revision: '3',
  reason: 'LOCAL TEST: y',
});
const journey05 = readFileSync(resolve(here, '..', '..', 'apps', 'customer', 'tests', 'real-app', 'J-wallet-05.pw.mjs'), 'utf8');
for (const listed of TEST_FRAUD_LIST) {
  assert.ok(journey05.includes(`FRAUD_LISTED = '${listed.address}'`), 'J-wallet-05 #2 lists another address; keep them the same');
  assert.match(listed.reason, /^LOCAL TEST: .{10,}/);
}

// Asset registry: the proposal names the row's revision and the action svc-ledger consumes; every TEST row is a valid
// edit body (unique EVM networks, the default among them) and is matched again once published, so a rerun is a no-op.
const assetRegistry = await load('packages/contracts/src/asset-registry.ts');
const assetProposal = assetEditProposal({ id: 'USDT' }, 3, 'sha256:x');
assert.deepEqual(
  [assetProposal.actionType, assetProposal.targetService],
  [assetRegistry.ASSET_EDIT_ACTION_TYPE, assetRegistry.ASSET_EDIT_TARGET_SERVICE],
  'asset edit action renamed; update assetEditProposal',
);
assert.deepEqual(
  [
    assetProposal.actionType,
    assetProposal.targetService,
    assetProposal.targetId,
    assetProposal.expectedVersion,
    assetProposal.policyVersion,
  ],
  ['ledger.asset_edit', 'svc-ledger', 'USDT', '3', 'local-test:v1'],
);
const ownerProfile = JSON.parse(readFileSync(resolve(here, '..', 'profiles', 'test-owner-values', 'ledger.json'), 'utf8'));
const usdtRow = TEST_ASSET_ROWS.find((row) => row.id === 'USDT');
assert.equal(String(usdtRow.precision), ownerProfile.values.LEDGER_ASSET_PRECISION_USDT.value);
assert.notEqual(ownerProfile.values.LEDGER_ASSET_PRECISION_USDT.value.trim(), '');
for (const row of TEST_ASSET_ROWS) {
  const ids = row.networks.map((n) => n.networkId);
  assert.equal(new Set(ids).size, ids.length, row.id);
  assert.ok(ids.includes(row.defaultNetworkId), row.id);
  assert.ok(row.allowedActions.includes('withdraw') && row.state === 'active', row.id);
  for (const n of row.networks) assert.ok(n.label.startsWith('TEST '), n.label);
  const published = { ...row, allowedActions: [...row.allowedActions].reverse(), revision: 4, updatedAt: '2026-10-23T00:00:00.000Z' };
  assert.ok(assetRowMatches(published, row), `${row.id} published again on every run`);
  assert.ok(!assetRowMatches({ ...published, networks: [] }, row), `${row.id} blank row taken as published`);
  assert.ok(!assetRowMatches({ ...published, precision: null }, row));
  assert.ok(!assetRowMatches(null, row));
  // A network whose contract or links changed is published again.
  const bare = { ...published, networks: published.networks.map((n) => ({ networkId: n.networkId, label: n.label })) };
  const known = row.networks.some((n) => n.contract || n.links?.length);
  assert.equal(assetRowMatches(bare, row), !known, `${row.id} a row without its contract or links taken as published`);
}
// USDC on TEST Ethereum is the one network with a contract and a link; both are TEST and the link is on a reserved domain.
const usdcEthereum = TEST_ASSET_ROWS.find((row) => row.id === 'USDC').networks.find((n) => n.networkId === 'ethereum');
assert.match(usdcEthereum.contract, /^0x7e57[0-9a-f]{36}$/);
assert.deepEqual(usdcEthereum.links, [{ label: 'TEST explorer', url: 'https://example.com/test-explorer/usdc' }]);

// The retired TEST row: named TEST, allows nothing, lists a TEST network, and is not one of the active rows deposits use.
assert.ok(TEST_RETIRED_ASSET_ROW.id.startsWith('TEST'));
assert.equal(TEST_RETIRED_ASSET_ROW.state, 'retired');
assert.deepEqual(TEST_RETIRED_ASSET_ROW.allowedActions, []);
assert.ok(TEST_RETIRED_ASSET_ROW.networks.every((n) => n.label.startsWith('TEST ')));
assert.ok(!TEST_ASSET_ROWS.some((row) => row.id === TEST_RETIRED_ASSET_ROW.id));
assert.ok(assetRowMatches({ ...TEST_RETIRED_ASSET_ROW, revision: 1, updatedAt: '2026-10-24T00:00:00.000Z' }, TEST_RETIRED_ASSET_ROW));
assert.ok(!assetRowMatches({ ...TEST_RETIRED_ASSET_ROW, state: 'active' }, TEST_RETIRED_ASSET_ROW), 'an unretired row taken as published');

// TEST deposit networks and terms: labelled, decimal strings for money, every pair on a published network, and a network row
// published once is left alone (version and clock aside) while any difference publishes it again.
assert.deepEqual(
  TEST_DEPOSIT_NETWORKS.map((n) => n.networkId),
  ['ethereum', 'base'],
);
for (const n of TEST_DEPOSIT_NETWORKS) {
  assert.ok(n.displayName.startsWith('TEST '), n.displayName);
  assert.equal(typeof n.feeEstimateAmount, 'string');
  const published = { ...n, assetCodes: [...n.assetCodes].reverse(), version: 3, updatedAt: '2026-10-24T00:00:00.000Z' };
  assert.ok(networkRowMatches(published, n), `${n.networkId} published again on every run`);
  assert.ok(
    networkRowMatches({ ...published, assetCodes: [...n.assetCodes, 'ETH'] }, n),
    'another asset on the network is not a difference',
  );
  assert.ok(!networkRowMatches({ ...published, assetCodes: ['USDC'] }, n), `${n.networkId} missing a TEST asset taken as published`);
  assert.ok(!networkRowMatches({ ...published, enabled: false }, n), `${n.networkId} switched off taken as published`);
  assert.ok(!networkRowMatches({ ...published, confirmationsRequired: null }, n));
  assert.ok(!networkRowMatches(null, n));
}
// The TEST networks ask for as many confirmations as the stack's svc-pay credits at, so the room's count and the credit agree.
{
  const { default: payService } = await import('./local-stack-services/pay.mjs');
  const payEnv = payService({
    c: () => ({}),
    secrets: { payTravelRuleKey: 'TEST-placeholder' },
    dbUrl: () => '',
    urlOf: () => '',
    PORTS: {},
    STATE: '/nonexistent/local-test-state',
  }).env();
  for (const n of TEST_DEPOSIT_NETWORKS) assert.equal(String(n.confirmationsRequired), payEnv.PAY_MIN_CONFIRMATIONS, n.networkId);
}
assert.equal(TEST_DEPOSIT_TERMS.length, 4);
for (const t of TEST_DEPOSIT_TERMS) {
  const network = TEST_DEPOSIT_NETWORKS.find((n) => n.networkId === t.networkId);
  assert.ok(network?.assetCodes.includes(t.assetId), `${t.assetId} on ${t.networkId} is not on a TEST network`);
  assert.equal(t.label, network.displayName);
  assert.equal(typeof t.minimumDeposit, 'string');
  // Exactly one TEST pair stays switched off, with a TEST note; every other pair is on with none.
  const off = t.assetId === TEST_HALTED_DEPOSIT.assetId && t.networkId === TEST_HALTED_DEPOSIT.networkId;
  assert.equal(t.enabled, !off);
  if (off) assert.match(t.haltNote, /^TEST: /);
  else assert.equal(t.haltNote, null);
  // Exactly one TEST pair, switched on, publishes an unsupported-case list, each case marked TEST; the rest publish none.
  const listed = t.assetId === TEST_UNSUPPORTED_DEPOSIT.assetId && t.networkId === TEST_UNSUPPORTED_DEPOSIT.networkId;
  if (listed) {
    assert.ok(t.enabled && t.unsupportedCases.length > 0);
    for (const item of t.unsupportedCases) assert.match(item, /^TEST: /);
  } else assert.deepEqual(t.unsupportedCases, []);
}
assert.equal(TEST_DEPOSIT_TERMS.filter((t) => !t.enabled).length, 1);
// TEST withdrawal limits for every verified level, none for an unverified account, and the stack's svc-pay enforces them.
assert.deepEqual([...TEST_WITHDRAWAL_LIMITS.tiers], ['basic', 'full', 'institutional']);
{
  const { default: payService } = await import('./local-stack-services/pay.mjs');
  const payEnv = payService({
    c: () => ({}),
    secrets: { payTravelRuleKey: 'TEST-placeholder' },
    dbUrl: () => '',
    urlOf: () => '',
    PORTS: {},
    STATE: '/nonexistent/local-test-state',
  }).env();
  assert.equal(payEnv.PAY_WITHDRAWAL_LIMITS, 'required');
  // J-wallet-05: a TEST custody signer on TEST Ethereum only, so TEST Base stays unconnected (#7).
  assert.equal(payEnv.PAY_TEST_WITHDRAW_SIGNER_NETWORKS, 'ethereum');
  // J-wallet-05 #8: the in-memory chain's TEST pace, so a real send is seen sending, and a send of 13 is refused by name.
  assert.equal(payEnv.PAY_TEST_CHAIN_SEND_DELAY_MS, '6000');
  assert.equal(payEnv.PAY_TEST_CHAIN_REFUSE_AMOUNT, '13');
}
// The TEST custody policy allows only wallet transfers on the TEST withdrawal networks (chain networks, not the rail id), labelled TEST, with no approval group, and
// asks one approval of the second founder for its own config task.
assert.equal(TEST_CUSTODY_POLICY_RULES.length, 1);
assert.match(TEST_CUSTODY_POLICY_RULES[0].id, /^TEST-/);
assert.deepEqual(JSON.parse(JSON.stringify(TEST_CUSTODY_POLICY_RULES[0])), {
  id: 'TEST-allow-wallet-sends',
  action: 'allow',
  match: { networks: ['ethereum', 'base'], destinationKinds: ['crypto'], txTypes: ['transfer'] },
});
assert.deepEqual({ ...TEST_CUSTODY_CONFIG_QUORUM }, { kind: 'config', requiredApprovals: 1, expirySeconds: 3600 });
assert.deepEqual(payProposal('pay.registry_change', 'sha256:abc'), {
  actionType: 'pay.registry_change',
  targetService: 'svc-pay',
  targetId: 'pay.registry_change',
  expectedVersion: '1',
  payloadHash: 'sha256:abc',
  policyVersion: MARKERS.policyVersion,
});

// Operators are labelled and distinct.
const a = operatorIdentity('a');
const b = operatorIdentity('B');
assert.notEqual(a.handle, b.handle);
for (const o of [a, b]) {
  assert.ok(o.handle.startsWith(MARKERS.operatorHandlePrefix) && /^[a-zA-Z0-9_]{3,32}$/.test(o.handle), o.handle);
  assert.ok(o.email.endsWith(MARKERS.operatorEmailDomain));
}
assert.throws(() => operatorIdentity('c'), /operators are a and b/);

// Which markets get a publication: active, orderable, spot, not paper, 24/7 crypto schedule only.
const base = { active: true, orderable: true, spot: true, paper: false, schedule: 'crypto-24x7' };
const picked = openableMarkets([
  { ...base, symbol: 'BTC/USDT' },
  { ...base, symbol: 'XAU/USD', schedule: 'cme-globex' },
  { ...base, symbol: 'EUR/USD', orderable: false, schedule: 'fx-global' },
  { ...base, symbol: 'PAPER/X', paper: true },
  { ...base, symbol: 'OFF/USDT', active: false },
  // The TEST session schedule is opened only on a TEST listing.
  { ...base, symbol: 'TSES/USD', schedule: 'test-sunday-minute', test: true },
  { ...base, symbol: 'REAL/USD', schedule: 'test-sunday-minute' },
]);
assert.deepEqual(
  picked.map((m) => m.symbol),
  ['BTC/USDT', 'TSES/USD'],
);

// A paper option has no book to open, but needs its lifecycle published to take a paper order. A live one gets neither.
{
  const option = { ...base, spot: false, option: true, symbol: 'TESTBTC55000C/USDC' };
  assert.deepEqual(openableMarkets([{ ...option, paper: true }]), []);
  assert.deepEqual(
    lifecycleMarkets([
      { ...base, symbol: 'BTC/USDT' },
      { ...option, paper: true },
      { ...option, symbol: 'LIVE' },
    ]).map((m) => m.symbol),
    ['BTC/USDT', 'TESTBTC55000C/USDC'],
  );
}

// TEST spot listings: labelled TEST, no dollar side needed, quoted by the market maker unless named unquoted, and opened
// like any spot book.
{
  assert.ok(TEST_SPOT_LISTINGS.some((l) => l.symbol === 'ETH/BTC'));
  for (const symbol of UNQUOTED_TEST_SPOT)
    assert.ok(
      TEST_SPOT_LISTINGS.some((l) => l.symbol === symbol),
      `${symbol} is listed`,
    );
  for (const l of TEST_SPOT_LISTINGS) {
    assert.match(l.displayName, /TEST/);
    assert.equal(l.symbol, `${l.baseAsset}/${l.quoteAsset}`);
    if (UNQUOTED_TEST_SPOT.includes(l.symbol)) {
      // Unquoted on purpose: no TEST price and not in the market maker's defaults.
      assert.equal(Object.hasOwn(TEST_PRICES, l.symbol), false, `${l.symbol} must stay unquoted`);
      assert.equal(DEFAULT_SYMBOLS.includes(l.symbol), false, `${l.symbol} is not in the market maker's defaults`);
    } else {
      assert.ok(TEST_PRICES[l.symbol]?.start, `${l.symbol} has a TEST price`);
      assert.ok(DEFAULT_SYMBOLS.includes(l.symbol), `${l.symbol} is in the market maker's defaults`);
    }
    assert.deepEqual(
      openableMarkets([{ ...base, symbol: l.symbol, test: true, schedule: l.schedule ?? 'crypto-24x7' }]).map((m) => m.symbol),
      [l.symbol],
    );
  }
  // The charts' market with no trades stays untraded: unquoted, open, and named by no journey but the charts' helper
  // (J-charts-desk-04 #4 found every market traded once another journey traded IFC/USDC, #8509 run 43731598319).
  assert.ok(UNQUOTED_TEST_SPOT.includes(UNTRADED_TEST_SPOT), `${UNTRADED_TEST_SPOT} stays unquoted`);
  assert.equal(TEST_SPOT_LISTINGS.find((l) => l.symbol === UNTRADED_TEST_SPOT)?.status ?? 'active', 'active');
  const realApp = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'customer', 'tests', 'real-app');
  const naming = readdirSync(realApp).filter(
    (f) => f.endsWith('.mjs') && readFileSync(join(realApp, f), 'utf8').includes(`'${UNTRADED_TEST_SPOT}'`),
  );
  assert.deepEqual(
    naming,
    ['charts-desk-studies.mjs'],
    `only the charts' helper names ${UNTRADED_TEST_SPOT}: a journey that trades it gives the charts' empty market a tape`,
  );
  // The spot seed refuses production and any database that does not look local or test.
  const local = 'postgres://u:p@127.0.0.1:15460/intafaced_local_test';
  assert.equal(localTestDatabaseUrl(local, {}), local);
  assert.throws(() => localTestDatabaseUrl(local, { NODE_ENV: 'production' }), /NODE_ENV is production/);
  assert.throws(() => localTestDatabaseUrl('postgres://u:p@db.example:5432/intafaced', {}), /does not look local or test/);
}

// The TEST business verification requirements: shaped as pay.kyb_entity_types accepts them, every key labelled test_, and
// a sole trader asked for different documents than a company (J-merchant-02 #3). `apply` publishes them.
{
  const KNOWN = [
    'private_company',
    'listed_company',
    'financial_institution',
    'fund',
    'trust',
    'non_profit',
    'government_owned',
    'family_office',
    'partnership',
    'sole_proprietorship',
  ];
  for (const t of TEST_KYB_ENTITY_TYPES) {
    assert.ok(KNOWN.includes(t.entityType), t.entityType);
    for (const key of [...t.documentKeys, ...t.peopleRoles, ...t.questionnaireKeys]) assert.match(key, /^test_[a-z0-9_]{1,58}$/);
    assert.ok(t.countries.length >= 1 && t.countries.every((c) => /^[A-Z]{2}$/.test(c)));
    // The journeys open their businesses in DE (merchant.mjs openBusiness).
    assert.ok(t.countries.includes('DE'));
  }
  const docs = (name) => TEST_KYB_ENTITY_TYPES.find((t) => t.entityType === name).documentKeys;
  assert.notDeepEqual(docs('private_company'), docs('sole_proprietorship'));
  assert.ok(TEST_KYB_UPLOAD_RULES.maxBytes >= 1 && TEST_KYB_UPLOAD_RULES.contentTypes.length >= 1);
}

// Tier planning: nobody with an approved full or institutional record is touched.
const users = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }, { id: 'u4' }];
const approved = new Map([
  ['u1', new Set(['full'])],
  ['u2', new Set(['basic'])],
  ['u3', new Set(['institutional'])],
]);
assert.deepEqual(
  needsFullTier(users, approved).map((u) => u.id),
  ['u2', 'u4'],
);

// refusalText reports the service's own words.
assert.equal(refusalText({ json: { error: { message: 'nope', data: { code: 'FORBIDDEN' } } }, text: '' }), 'nope [FORBIDDEN]');
assert.equal(refusalText({ json: null, text: 'plain' }), 'plain');

// Founder sign-ins: none until both founders are enrolled, then a and b in vault order, keyed like their TOTP steps.
{
  const vault = draftFounderVault();
  assert.deepEqual(founderSignIns(null), []);
  assert.deepEqual(founderSignIns(vault), []);
  vault.founders.forEach((f, i) => Object.assign(f, { userId: `user-${i}`, totpSecret: `SECRET${i}`, totpConfirmed: true }));
  const pair = founderSignIns(vault);
  assert.deepEqual(
    pair.map((f) => [f.key, f.handle, f.totpSecret]),
    [
      ['a', 'local_test_founder_a', 'SECRET0'],
      ['b', 'local_test_founder_b', 'SECRET1'],
    ],
  );
  assert.ok(pair.every((f) => f.email && f.password));
  vault.founders[1].totpConfirmed = false;
  assert.deepEqual(founderSignIns(vault), [], 'a founder without a confirmed second factor cannot sign in');
}
// trade-audit reads as founder a alone: one login, one TOTP step, and founder b's step untouched, so a journey that has
// founder b in the console (J-cex-spot-18 #5) never waits on the 30 s TOTP clock for b because of an audit read.
{
  const stateDir = mkdtempSync(join(tmpdir(), 'gates-audit-'));
  const vault = draftFounderVault();
  vault.founders.forEach((f, i) => Object.assign(f, { userId: `user-${i}`, totpSecret: `SECRET${i}`, totpConfirmed: true }));
  writeFileSync(join(stateDir, FOUNDER_VAULT_NAME), JSON.stringify(vault));
  writeFileSync(join(stateDir, FOUNDER_STEPS_NAME), JSON.stringify({ a: 10, b: 20 }));
  const logins = [];
  const queries = [];
  const ctx = {
    paths: { stateDir },
    sessionCache: {},
    clock: () => 20 * 30_000,
    sleep: async () => assert.fail('a fresh step was free: nothing waits on the clock'),
    log: () => {},
    totp: { totp: (secret, { at }) => `${secret}@${at.getTime() / 30_000}` },
    secrets: { jwt: 'jwt' },
    tokens: { issueAccessToken: async (claims) => ({ token: `minted:${claims.userId}:${claims.scopes.join(',')}` }) },
    edge: {
      mutate: async (_svc, proc, input) => {
        logins.push([proc, input.identifier, input.totpCode]);
        const sid = Buffer.from(JSON.stringify({ sid: 'sess-a' })).toString('base64url');
        return { status: 200, json: { result: { data: { userId: 'user-0', accessToken: `h.${sid}.s` } } } };
      },
      query: async (svc, proc, input, token) => {
        queries.push([svc, proc, input.cursor, token]);
        const page = input.cursor ? { rows: [{ id: 'r2' }], nextCursor: null } : { rows: [{ id: 'r1' }], nextCursor: 'c1' };
        return { status: 200, json: { result: { data: page } } };
      },
    },
  };
  const rows = await tradeAudit(ctx, { kind: 'venue_orders.get', account: 'cust-1' });
  assert.deepEqual(
    rows.map((r) => r.id),
    ['r1', 'r2'],
    'every page, oldest first',
  );
  assert.deepEqual(logins, [['auth.login', vault.founders[0].email, 'SECRET0@20']], 'founder a alone signs in, once');
  assert.ok(
    queries.every(
      ([svc, proc, , token]) => svc === 'trade' && proc === 'admin.audit.feed' && token === 'minted:user-0:admin:read,admin:write',
    ),
  );
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, FOUNDER_STEPS_NAME), 'utf8')), { a: 20, b: 20 }, "founder b's step is untouched");
  await tradeAudit(ctx, { kind: 'venue_orders.get', account: 'cust-1' });
  assert.equal(logins.length, 1, 'within one command the sign-in is kept');
  assert.equal(await founderSession(ctx, 'a'), await founderSession(ctx, 'a'));
  rmSync(stateDir, { recursive: true, force: true });
}
// populate (which approves only its friend) does not submit the founders' requests. That verify does is held by every
// journeys shard: its `apply` publishes the P2P methods as the founders, which svc-p2p refuses without their verified tier.
{
  const { verifyFriend } = await import('./local-test-world.mjs');
  const friend = { userId: 'friend-1' };
  const before = { users: [], approved: new Map(), pending: [{ userId: 'friend-1', tier: 'full' }] };
  const calls = [];
  const gates = {
    makeContext: async () => 'gctx',
    listAccountsAndTiers: () => before,
    submitOwnedAccounts: async (...args) => (calls.push(['submit', ...args]), []),
    approvePending: async (...args) => (calls.push(['approve', ...args]), [{ ok: true }]),
  };
  const v = await verifyFriend({ log: () => {}, secrets: {} }, friend, gates);
  assert.deepEqual(v, { ok: true, why: '1 approved' });
  assert.deepEqual(
    calls,
    [
      ['submit', 'gctx', before],
      ['approve', 'gctx', null, { userIds: ['friend-1'] }],
    ],
    "populate submits only the owned accounts (no { founders: true }) and approves only the friend's request",
  );
  // Another pending request stops it before anything is approved.
  calls.length = 0;
  before.pending.push({ userId: 'someone-else', tier: 'full' });
  assert.equal((await verifyFriend({ log: () => {}, secrets: {} }, friend, gates)).ok, false);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['submit'],
    'nothing approved when someone else is pending',
  );
}

// The CLI help names every command.
{
  const named = gatesUsage()
    .replace(/^usage: local-test-gates\.mjs /, '')
    .split(' | ')
    .map((c) => c.split(' ')[0]);
  for (const cmd of ['apply', 'operators', 'lifecycle', 'open', 'verify', 'status']) assert.ok(named.includes(cmd), cmd);
}

// Charts owner values (C-ops-04): the LOCAL TEST values are the documented ones, IFC/USDT is never given one, and the
// data class approval hashes exactly as svc-trade recomputes it (the same golden vector as its router test).
assert.deepEqual(TEST_CHART_COUNTS, {
  compareCap: 3,
  chartCountLimit: 4,
  drawingCap: 50,
  brushPointCap: 2000,
  delayedBoundarySeconds: 30,
  staleAgeSeconds: 35,
  renderBudgetMs: 500,
  orderProtectionBps: 500,
  queueFillWindowSeconds: 300,
});
assert.deepEqual(TEST_CHART_DATA_CLASSES, { 'BTC/USDT': 'real_time', 'ETH/USDT': 'real_time' });
assert.equal(Object.keys(TEST_CHART_DATA_CLASSES).includes('IFC/USDT'), false, 'IFC/USDT stays unset on purpose');
assert.equal(
  chartDataClassPayloadHash({ symbol: 'BTC/USDT', dataClass: 'real_time', expectedVersion: '0', reason: 'list BTC for the charts pilot' }),
  'sha256:d51ed1f6e5d8fc7ea6c05ea66c3ebd4f92df8647963ae67d3b53710de74a6e67',
);
const proposal = chartDataClassProposal({ symbol: 'ETH/USDT', dataClass: null, expectedVersion: '2', reason: 'TEST: clear it' });
assert.equal(proposal.actionType, CHART_DATA_CLASS_ACTION);
assert.equal(proposal.actionType, 'trade.chart_data_class_set');
assert.equal(proposal.targetService, 'svc-trade');
assert.equal(proposal.targetId, 'ETH/USDT');
assert.equal(proposal.expectedVersion, '2');
assert.equal(proposal.policyVersion, 'trade-chart-data-class-v1', 'the same policy version the founder page proposes');
assert.match(proposal.payloadHash, /^sha256:[0-9a-f]{64}$/);

// TOTP steps: never a step identity already consumed (it refuses any step at or before the last one), never one before
// the current step, and the step after the current one only because identity accepts one step of clock skew. Pinned to
// identity's own window, so a narrower window there fails here instead of in every journeys shard.
assert.equal(nextTotpStep(0, 100), 100, 'a fresh operator signs in with the current step');
assert.equal(nextTotpStep(90, 100), 100, 'an old last step gives the current one, not the one after it');
assert.equal(nextTotpStep(99, 100), 100);
assert.equal(nextTotpStep(100, 100), 101, 'the current step spent: the next one, inside the skew window, without waiting');
assert.equal(nextTotpStep(101, 100), null, 'both spent: wait for the clock');
assert.equal(nextTotpStep(105, 100), null);
assert.equal(nextTotpStep(undefined, 100), 100);
assert.equal(nextTotpStep('not a step', 100), 100, 'an unreadable last step never waits forever');

// A refused code (auth.mfa_invalid) at the window edge: the retry counts as spent every step identity can hold by now
// (one past its clock), so it waits for the next window and never sends a step identity may already have consumed.
assert.equal(stepAfterRefusal(101, 100), 101, 'the step after the current one was refused: it stays the floor');
assert.equal(stepAfterRefusal(100, 100), 101, 'the current step was refused: the one after it may be spent too');
assert.equal(stepAfterRefusal(99, 100), 101, 'the clock moved on: anything up to the step after it may be spent');
assert.equal(stepAfterRefusal('not a step', 100), 101);
assert.equal(nextTotpStep(stepAfterRefusal(101, 100), 100), null, 'no fresh step left in this window: wait');
assert.equal(nextTotpStep(stepAfterRefusal(101, 100), 101), 102, 'the next window gives a step identity cannot hold');

// operatorLogin on a fake clock: run 833 shard 9's shape, founder a's code for the step after the current one refused
// as auth.mfa_invalid 0.98 s into a window. One retry, logged with both steps, at a step only the next window opens.
{
  const STEP = 30_000;
  const refusal = { status: 401, json: { error: { message: 'auth.mfa_invalid', data: { code: 'UNAUTHORIZED' } } }, text: '' };
  const signedIn = (sid) => ({
    status: 200,
    json: { result: { data: { userId: 'u-a', accessToken: `h.${Buffer.from(JSON.stringify({ sid })).toString('base64url')}.s` } } },
  });
  const fakeCtx = (answers) => {
    let now = 55 * STEP + 980;
    const ctx = {
      sent: [],
      logs: [],
      clock: () => now,
      sleep: async (ms) => void (now += ms),
      log: (line) => ctx.logs.push(line),
      totp: { totp: (_secret, { at }) => `code@${at.getTime() / STEP}` },
      edge: {
        mutate: async (_svc, proc, input) => {
          ctx.sent.push({ proc, code: input.totpCode, step: Math.floor(now / STEP) });
          return answers.shift();
        },
      },
    };
    return ctx;
  };

  const op = { handle: 'local_test_founder_a', email: 'a@local.test', password: 'p', totpSecret: 'S', lastStep: 55 };
  const ok = fakeCtx([refusal, signedIn('sess-2')]);
  assert.match(await operatorLogin(ok, op), /^h\./);
  assert.deepEqual(
    ok.sent.map((s) => [s.code, s.step]),
    [
      ['code@56', 55],
      ['code@57', 56],
    ],
    'the retry waits for the next window and sends a step after any identity can hold',
  );
  assert.equal(op.lastStep, 57, 'the step the retry spent is the one recorded for the next tool');
  assert.equal(op.sessionId, 'sess-2');
  assert.deepEqual(ok.logs, [
    'operator local_test_founder_a: identity refused TOTP step 56 at step 55 (auth.mfa_invalid); signing in once more at the next window',
    'operator local_test_founder_a: signed in at TOTP step 57 on the retry',
  ]);

  const twice = fakeCtx([refusal, refusal]);
  await assert.rejects(
    operatorLogin(twice, { ...op, lastStep: 55 }),
    /login refused \(401\): auth\.mfa_invalid \[UNAUTHORIZED\] \(retried at TOTP step 57 after step 56 was refused\)/,
    'a second refusal stops the run, naming both steps',
  );
  assert.equal(twice.sent.length, 2, 'one retry, never a loop');

  const wrongPassword = { status: 401, json: { error: { message: 'auth.invalid_credentials', data: { code: 'UNAUTHORIZED' } } } };
  const other = fakeCtx([wrongPassword, signedIn('never')]);
  await assert.rejects(operatorLogin(other, { ...op, lastStep: 55 }), /auth\.invalid_credentials/);
  assert.equal(other.sent.length, 1, 'only auth.mfa_invalid is retried');

  const noFactor = fakeCtx([refusal]);
  await assert.rejects(operatorLogin(noFactor, { handle: 'op', password: 'p', totpSecret: null, lastStep: 0 }), /auth\.mfa_invalid/);
  assert.equal(noFactor.sent.length, 1, 'an account without a second factor is never retried');
}
for (let last = 95; last <= 102; last += 1) {
  const step = nextTotpStep(last, 100);
  if (step !== null) assert.ok(step > last && step >= 100 && step <= 100 + TOTP_SKEW_STEPS, `last ${last} gave ${step}`);
}
// Identity, with its default skew window, takes a code TOTP_SKEW_STEPS steps ahead of its clock and none further: the
// gates look ahead no further than identity accepts, and founderStepRefused counts no step past that as held.
{
  const identityTotp = await load('services/svc-identity/src/auth/totp.ts');
  const secret = identityTotp.generateSecret();
  const current = 59_000_000;
  const at = (step) => new Date(step * 30_000);
  const ahead = identityTotp.totp(secret, { at: at(current + TOTP_SKEW_STEPS) });
  assert.equal(
    identityTotp.matchTotpStep(secret, ahead, { at: at(current) }),
    BigInt(current + TOTP_SKEW_STEPS),
    "the gates look ahead no further than identity's skew window",
  );
  const beyond = identityTotp.totp(secret, { at: at(current + TOTP_SKEW_STEPS + 1) });
  if (beyond !== ahead)
    assert.equal(identityTotp.matchTotpStep(secret, beyond, { at: at(current) }), null, 'identity holds no step past the skew');
}
// `apply` waits out Edge's authority cache after verify, so svc-p2p reads the founders' new tier: pinned to Edge's cap.
assert.equal(
  (await load('services/svc-edge/src/live-authority.ts')).AUTHORITY_POSITIVE_CACHE_MAX_MS,
  EDGE_AUTHORITY_CACHE_MAX_MS,
  "the gates wait exactly as long as Edge's authority cache can hold a session's tier",
);

// The platform posting freeze: what svc-ledger's freeze and thaw doors ask identity to consume is exactly the
// proposal, bound to the version the ledger reports, and identity holds both verbs for founders.
const version = '2026-10-29 05:00:00.123456+00';
const on = postingFreezeProposal(true, version);
assert.deepEqual(
  [on.actionType, on.targetService, on.targetId, on.expectedVersion, on.policyVersion],
  ['ledger.freeze', 'svc-ledger', 'posting_freeze', version, 'local-test:v1'],
);
assert.equal(on.payloadHash, sha({ actionType: 'ledger.freeze', reason: POSTING_FREEZE_REASON.trim() }));
const off = postingFreezeProposal(false, version);
assert.deepEqual([off.actionType, off.targetId, off.expectedVersion], ['ledger.unfreeze', 'posting_unfreeze', version]);
assert.equal(off.payloadHash, sha({ actionType: 'ledger.unfreeze' }));
assert.throws(() => postingFreezeProposal(true, undefined), /freeze version/);
assert.throws(() => postingFreezeProposal(false, ''), /freeze version/);
{
  // svc-ledger is Rust: crates/svc-ledger/tests/approval_hash.rs pins `approval::payload_hash` to these two hashes, and
  // crates/svc-ledger/tests/freeze_pg.rs holds its freeze and thaw doors to consume exactly that hash, target and the
  // version the door read first.
  assert.equal(on.payloadHash, 'sha256:75e03078ba5a7d6c65daafd26a9d40eb1ad8f0b1af47d76609c55bc44646b769', 'freeze consume changed');
  assert.equal(off.payloadHash, 'sha256:465e5da4d26d18b0df079034b1ed4c1004cce88f549c4c9df87b1fa269250b3f', 'unfreeze consume changed');
  const { audienceOfApproval } = await load('services/svc-identity/src/auth/action-approval-audience.ts');
  for (const p of [on, off]) assert.equal(audienceOfApproval(p), 'founder', `${p.actionType} is founder-level`);
}
// svc-ledger wants a reason of 12 to 500 characters after trimming; the freeze carries the LOCAL TEST label.
assert.ok(POSTING_FREEZE_REASON.trim().length >= 12 && POSTING_FREEZE_REASON.length <= 500);
assert.ok(POSTING_FREEZE_REASON.startsWith(MARKERS.label));
// Planning, from the record founder A reads, before anyone else signs in.
const ours = { frozen: true, reason: POSTING_FREEZE_REASON, actor: 'f-a', version };
const open0 = { frozen: false, reason: null, actor: null, version };
assert.deepEqual(postingFreezePlan(open0, false), { action: 'skip' });
assert.deepEqual(postingFreezePlan(ours, true), { action: 'skip' });
assert.deepEqual(postingFreezePlan(open0, true), { action: 'run' });
assert.deepEqual(postingFreezePlan(ours, false), { action: 'run' });
// A freeze this tool did not set is refused both ways: `off` never lifts it, `on` never reports it as its own.
const foreignState = { frozen: true, reason: 'reconciliation mismatch on USDT', actor: 'reconciliation', version };
for (const want of [true, false]) {
  const plan = postingFreezePlan(foreignState, want);
  assert.equal(plan.action, 'refuse', `foreign freeze, ${want ? 'on' : 'off'}`);
  assert.match(plan.why, /reconciliation mismatch on USDT.*reconciliation/);
}
// No state, or a change with no version to bind the approval to, refuses before any second sign-in.
assert.equal(postingFreezePlan(null, true).action, 'refuse');
assert.equal(postingFreezePlan({ reason: null }, true).action, 'refuse');
assert.match(postingFreezePlan({ ...open0, version: undefined }, true).why, /version/);
assert.match(postingFreezePlan({ ...ours, version: '' }, false).why, /version/);
assert.deepEqual(postingFreezePlan({ ...open0, version: undefined }, false), { action: 'skip' });
// Usage is checked before the stack is: a bad or missing on|off exits 2 without reading any marker.
for (const args of [['posting-freeze'], ['posting-freeze', 'maybe']]) {
  const r = spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: tmpdir() }, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /usage: local-test-gates\.mjs posting-freeze on\|off/);
  assert.doesNotMatch(r.stderr, /refusing/);
}
// engine-drop and trade-audit (J-cex-spot-18 #3, #5): usage is checked before the stack is, so a typo drops nothing.
for (const [args, usage] of [
  [['engine-drop'], /usage: local-test-gates\.mjs engine-drop <SYMBOL> <orderId>/],
  [['engine-drop', 'BTC/USDT'], /usage: local-test-gates\.mjs engine-drop <SYMBOL> <orderId>/],
  [['trade-audit', '--kind', 'orders.get'], /usage: local-test-gates\.mjs trade-audit --kind <kind> --account <userId>/],
  [['trade-audit', '--account', 'u-1'], /usage: local-test-gates\.mjs trade-audit --kind <kind> --account <userId>/],
  // chart-count (J-charts-desk-02 #2): only a TEST charts count, only a whole number above zero.
  [['chart-count'], /usage: local-test-gates\.mjs chart-count <compareCap\|/],
  [['chart-count', 'staleAgeSeconds'], /usage: local-test-gates\.mjs chart-count </],
  [['chart-count', 'staleAgeSeconds', '0'], /usage: local-test-gates\.mjs chart-count </],
  [['chart-count', 'staleAgeSeconds', '1.5'], /usage: local-test-gates\.mjs chart-count </],
  [['chart-count', 'dataClass', '5'], /usage: local-test-gates\.mjs chart-count </],
]) {
  const r = spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: tmpdir() }, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, usage);
  assert.doesNotMatch(r.stderr, /refusing/);
}
// engine-drop loses exactly one cancel: matching's orderCancelled for that order, on svc-trade's own durable consumer.
{
  const bytes = (env) => new TextEncoder().encode(JSON.stringify(env));
  const cancel = (orderId) => ({
    subject: 'intafaced.matching.order.cancelled',
    payload: { orderId, marketId: 'm', remainingQty: '1', sequence: 1 },
  });
  assert.equal(isCancelOf(bytes(cancel('o-1')), 'o-1'), true);
  assert.equal(isCancelOf(bytes(cancel('o-2')), 'o-1'), false, "another order's cancel is handed back, never lost");
  assert.equal(isCancelOf(bytes({ ...cancel('o-1'), subject: 'intafaced.matching.order.filled' }), 'o-1'), false);
  assert.equal(isCancelOf(new TextEncoder().encode('not json'), 'o-1'), false);
  // svc-trade's env module reads its settings at import; these labelled placeholders (svc-trade's own vitest ones) let it
  // load, and nothing here opens a connection.
  const placeholders = {
    DATABASE_URL: 'postgres://local-test@127.0.0.1:5432/local_test_unused',
    DATABASE_POOL_MAX: '2',
    EDGE_PRINCIPAL_SECRET: 'test-only-edge-principal-secret-0123456789',
    INTERNAL_SERVICE_SECRET: 'test-only-internal-service-secret-0123456789',
  };
  const unset = Object.keys(placeholders).filter((k) => process.env[k] === undefined);
  for (const k of unset) process.env[k] = placeholders[k];
  let subscribeMatchingEvents;
  try {
    ({ subscribeMatchingEvents } = await load('services/svc-trade/src/events.ts'));
  } finally {
    for (const k of unset) delete process.env[k];
  }
  const subscribed = [];
  const bus = {
    subscribe: async (name, _handler, options) => {
      subscribed.push({ name, durable: options?.durable });
      return { unsubscribe: async () => {} };
    },
  };
  await subscribeMatchingEvents(bus, {});
  assert.deepEqual(
    subscribed.filter((s) => s.name === 'orderCancelled').map((s) => s.durable),
    [TRADE_CANCELS.durable],
    "trade's cancel consumer is the one named",
  );
  // The stream prefix the stack hands svc-trade and svc-matching at start (their NATS_STREAM_PREFIX).
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const prefixes = localTestServiceEnvs()
    .filter((d) => d.name === 'trade' || d.name === 'matching')
    .map((d) => d.env.NATS_STREAM_PREFIX);
  assert.equal(prefixes.length, 2, 'the stack starts trade and matching');
  for (const prefix of prefixes) assert.equal(TRADE_CANCELS.stream, `${prefix}_MATCHING`, "the stack's own matching stream");
}
// scoped-session: the founder scopes come from the stack's own identity definition, never a copy, and less one only.
{
  const identityDef = readFileSync(resolve(here, 'local-stack-services/identity.mjs'), 'utf8');
  const literal = /IDENTITY_FOUNDER_SESSION_SCOPES: '([^']+)'/.exec(identityDef)?.[1];
  assert.ok(literal, 'identity.mjs still names the founder session scopes as one literal');
  const scopes = await stackFounderScopes(mkdtempSync(join(tmpdir(), 'scoped-')));
  assert.deepEqual(scopes, literal.split(','), "the founder scopes are identity's own list");
  assert.deepEqual(scopesWithout(['a:x', 'b:y', 'c:z'], 'b:y'), ['a:x', 'c:z']);
  assert.throws(
    () => scopesWithout(['a:x', 'b:y'], 'b:yy'),
    /b:yy is not a founder session scope/,
    'a misspelt scope never passes as left out',
  );
}
// copy-rewind moves only the named follow of the fill's leader, to just before that fill; anything else is refused.
{
  const fill = '0b9f2c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b';
  const sql = copyCursorRewindSql('follow-1', fill.toUpperCase());
  assert.ok(sql.includes(`WHERE id = '${fill}'::uuid`), 'the fill id is matched lowercased');
  assert.ok(sql.includes("c.follow_id = 'follow-1' AND c.leader_id = f.leader"), "only that follow, and only of the fill's leader");
  assert.ok(sql.includes("date_trunc('milliseconds', created_at)"), "the driver's own millisecond order");
  assert.ok(sql.includes('p.id::text < f.id::text'), 'the cursor lands just before the fill, so the fill is tried again');
  const venueFill = 'venue:0x1111111111111111111111111111111111111111:1795500000123:sim-fill-7';
  const venueSql = copyCursorRewindSql('follow-1', venueFill);
  assert.ok(
    venueSql.includes("TIMESTAMPTZ 'epoch' + (1795500000123::bigint * INTERVAL '1 millisecond')"),
    'venue fill rewinds to its exact ms',
  );
  assert.ok(venueSql.includes('copy_cursor_fill = NULL'), 'venue fill clears cursor fill so the fill at that ms is read again');
  assert.ok(venueSql.includes("c.follow_id = 'follow-1' AND v.follow_id = c.follow_id"), 'only a venue-bound follow moves');
  for (const [followId, fillId] of [
    ["x'; DROP TABLE trade.copy_follows; --", fill],
    ['follow-1', "0b9f2c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b' OR '1'='1"],
    ['follow-1', "venue:0x1111111111111111111111111111111111111111:1795500000123:x'; DROP TABLE trade.copy_follows; --"],
    ['follow-1', 'venue:0xshort:1795500000123:sim-fill-7'],
    ['follow-1', 'not-a-fill'],
    ['', fill],
    [undefined, undefined],
  ]) {
    assert.throws(() => copyCursorRewindSql(followId, fillId), /usage: local-test-gates.mjs copy-rewind/);
  }
  // psql -At prints the RETURNING row and then its command tag; only the row counts (J-copy-bots-otc-03 #5 was refused
  // with one row updated, because the tag line was counted as a second row).
  const printed = [['follow-1', '2026-10-30 13:49:58.875+00', ''], ['UPDATE 1']];
  assert.deepEqual(copyRewindRows(printed), [['follow-1', '2026-10-30 13:49:58.875+00', '']]);
  assert.deepEqual(copyRewindRows([['UPDATE 0']]), [], 'no follow matched: no row, so the command refuses');
}

// The sealed cookie opens only as the console opens it: same key, same cookie name and origin in the AAD.
{
  const key = Buffer.alloc(32, 7);
  const secret = key.toString('base64url');
  const session = { userId: 'u', accessToken: 't', refreshToken: 'r', expiresAt: 'e', issuedAt: 'i', csrf: 'c' };
  const open = (value, origin) => {
    const bytes = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    decipher.setAAD(Buffer.from(`${ADMIN_SESSION_COOKIE}\n${origin}\nv1`));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
  };
  const sealed = sealConsoleSession(session, { secret, origin: 'http://127.0.0.1:3100' });
  assert.deepEqual(open(sealed, 'http://127.0.0.1:3100'), session);
  assert.throws(() => open(sealed, 'http://127.0.0.1:3101'), 'a cookie sealed for one origin never opens on another');
  assert.throws(() => sealConsoleSession(session, { secret: 'short', origin: 'x' }), /32-byte/);
  // The console itself opens what scoped-session seals: its cookie name, cipher, AAD and session keys.
  const consoleSession = await load('apps/admin/src/lib/founder-session.ts');
  assert.equal(ADMIN_SESSION_COOKIE, consoleSession.ADMIN_COOKIE, "the console's cookie name");
  const now = new Date();
  // The fields scoped-session seals, with values of the kinds it seals (a 15-minute session, a 32-byte CSRF token).
  const live = {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'h.p.s',
    refreshToken: 'r',
    expiresAt: new Date(now.getTime() + 15 * 60_000).toISOString(),
    issuedAt: new Date(now.getTime() - 1_000).toISOString(),
    csrf: randomBytes(32).toString('base64url'),
  };
  const origin = 'http://127.0.0.1:3100';
  const config = { origin, edgeUrl: 'http://127.0.0.1:14500', key };
  const cookie = `${ADMIN_SESSION_COOKIE}=${sealConsoleSession(live, { secret, origin })}`;
  assert.deepEqual(consoleSession.openFounderSession(cookie, config, now), live, 'the console opens the sealed session');
  const refused = (e) => e instanceof consoleSession.AdminSessionError && e.code === 'admin.session_required';
  assert.throws(() => consoleSession.openFounderSession(cookie, { ...config, origin: 'http://127.0.0.1:3101' }, now), refused);
  assert.throws(() => consoleSession.openFounderSession(cookie, { ...config, key: Buffer.alloc(32, 8) }, now), refused);
  const extra = `${ADMIN_SESSION_COOKIE}=${sealConsoleSession({ ...live, scopes: 'x' }, { secret, origin })}`;
  assert.throws(() => consoleSession.openFounderSession(extra, config, now), refused, 'the console takes only its own session keys');
}

console.log('local-test-gates: marker, builder, hash and planning checks passed');

// The founder console's refused sign-in is recorded at a step after any identity can hold, so the next sign-in cannot
// replay it (J-cex-spot-18 #4, main run 42427369496). The refused sign-in itself fails its test.
{
  const STEP = 30_000;
  const state = mkdtempSync(join(tmpdir(), 'local-test-gates-founder-steps-'));
  try {
    const ctx = { paths: { stateDir: state }, clock: () => 100 * STEP + 5_000 };
    const stepsFile = join(state, 'founder-totp-steps.json');
    writeFileSync(stepsFile, JSON.stringify({ a: 7, b: 101 }));
    // Founder b's last code was step 101 (the step after the current one); the refusal counts it spent, and step 101
    // too (the latest identity can hold at step 100), so the next code is step 102 or later. Founder a is untouched.
    assert.deepEqual(founderStepRefused(ctx, 'b'), { refused: 101, current: 100, next: 101 });
    assert.deepEqual(JSON.parse(readFileSync(stepsFile, 'utf8')), { a: 7, b: 101 });
    writeFileSync(stepsFile, JSON.stringify({ a: 7, b: 99 }));
    assert.deepEqual(founderStepRefused(ctx, 'b'), { refused: 99, current: 100, next: 101 });
    assert.equal(JSON.parse(readFileSync(stepsFile, 'utf8')).b, 101, 'a refused step 99 at step 100 is recorded as 101');
    assert.equal(nextTotpStep(101, 100), null, 'so the next sign-in waits for the clock rather than resend a step identity may hold');
    assert.equal(nextTotpStep(101, 101), 102);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

// #10632: a person's TEST partner token carries the scope svc-bank's door asks of `testPartner.set` and `testPartner.fund`
// (a token with no scopes was refused `403 Scope "bank:write" is required` on every beta pass), and nothing more.
{
  const calls = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'crates', 'svc-bank', 'src', 'door', 'calls.rs'),
    'utf8',
  );
  for (const path of ['testPartner.set', 'testPartner.fund']) {
    const at = calls.indexOf(`path: "${path}",`);
    assert.ok(at > 0, `${path} is in svc-bank's door`);
    const scope = /scope: "([^"]+)"/.exec(calls.slice(at))?.[1];
    assert.ok(PERSON_TEST_PARTNER_SCOPES.includes(scope), `${path} needs ${scope}, which the person's TEST partner token carries`);
  }
  assert.deepEqual([...PERSON_TEST_PARTNER_SCOPES], ['bank:read', 'bank:write']);
  let minted;
  const ctx = {
    secrets: { jwt: 'test-secret' },
    tokens: { issueAccessToken: async (claims, opts) => ((minted = { claims, opts }), { token: 'tok' }) },
  };
  const ids = { userId: '76030d60-1af1-467f-96ae-b6bbbb47acb2', sessionId: 'b38c4959-f293-4386-b979-96b5e678b919' };
  assert.equal(await personToken(ctx, ids), 'tok');
  assert.deepEqual(minted.claims, { ...ids, scopes: ['bank:read', 'bank:write'], tier: 'none', mfa: false });
  assert.equal(minted.opts.accessTtlSeconds, 120);
  await assert.rejects(personToken(ctx, { userId: 'x', sessionId: ids.sessionId }), /needs a user id and a live session id/);
}

await source.unregister();
rmSync(sourceDir, { recursive: true, force: true });
