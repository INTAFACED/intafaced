import assert from 'node:assert/strict';
import test from 'node:test';
import { onGithub, screensOnly, startGate, walksFor } from './stack-rule.mjs';

const agent = { CLAUDECODE: '1' };
const walks = ['next-front-venue.pw.mjs', 'next-front-return-venue.pw.mjs', 'next-phone-venue.pw.mjs', 'next-door.pw.mjs'];
const start = (files, more = {}) =>
  startGate({ env: agent, platform: 'linux', files, holdsClaim: false, branch: 'fix/glass', walks, ...more });
const NEXT = 'apps/customer/src/next/';
const SCREEN = `${NEXT}ui/phone/dock.tsx`;

// Catches: a change to money, orders, the sign-in, a service or the database refused its own stack because it also touches a screen.
test('only a change that just draws is refused; whatever reaches further keeps its local stack', () => {
  for (const files of [[SCREEN], [`${NEXT}ui/desk/parts/ladder.css`], [SCREEN, `${NEXT}ui/phone/dock.test.tsx`, 'docs/x.md']])
    assert.match(start(files), /touches only screens/, files.join(' '));
  for (const beside of [
    'services/svc-trade/src/index.ts',
    'services/svc-identity/drizzle/0001_x.sql',
    'crates/svc-ledger/src/main.rs',
    'packages/money-math/src/index.ts',
    'packages/db/src/claim.ts',
    'package.json',
    'apps/customer/src/features/session/store.ts',
    'apps/admin/src/components/kyc-approve.tsx',
    'apps/customer/src/somewhere-new/x.ts',
    ...['live/deal/send.ts', 'plug.ts', 'base/total.ts', 'enter/whole.tsx', 'ui/door/steps.tsx', 'ui/desk/Review.tsx'].map((f) => NEXT + f),
    ...['ui/desk/parts/Ticket.tsx', 'ui/glass/money-form.tsx', 'ui/wallet/index.tsx', 'ui/columns/sure.tsx'].map((f) => NEXT + f),
  ]) {
    assert.equal(screensOnly([SCREEN, beside]), false, beside);
    assert.equal(start([SCREEN, beside]), null, beside);
  }
});

test('the rule holds agents only, and a stack that already runs stays usable', () => {
  assert.equal(start([SCREEN], { env: {} }), null);
  assert.equal(start([SCREEN], { env: { ...agent, CI: 'true' } }), null);
  assert.equal(start([SCREEN], { holdsClaim: true }), null);
  assert.match(start([SCREEN], { env: { T3CODE_THREAD_ID: 'x' } }), /^refusing/);
  assert.match(start(['services/svc-trade/src/index.ts', SCREEN], { platform: 'darwin' }), /^refusing/);
});

// Catches: a cloud session refused the stack it needs to walk a changed screen, though it shares its machine with nobody.
test('a cloud session on Linux may start a stack for any change, and nobody else gains by it', () => {
  const cloud = { ...agent, CLAUDE_CODE_REMOTE: 'true' };
  for (const files of [[SCREEN], ['docs/x.md'], ['apps/customer/tests/real-app/next-door.pw.mjs'], null])
    assert.equal(start(files, { env: cloud }), null, String(files));
  assert.match(start([SCREEN], { env: cloud, platform: 'darwin' }), /^refusing/);
  assert.match(start([SCREEN], { env: { ...agent, CLAUDE_CODE_REMOTE: 'false' } }), /^refusing/);
});

test('a refusal carries the command for this branch and the walks that show the change', () => {
  const say = start([SCREEN, 'apps/customer/tests/real-app/next-door.pw.mjs']);
  assert.match(
    say,
    /git push -u origin HEAD && node tooling\/ci\/journey-run\.mjs fix\/glass next-door\.pw\.mjs next-phone-venue\.pw\.mjs /,
  );
  assert.match(onGithub({ files: null, branch: 'main', walks: [] }), /git switch -c <branch> .* next-front-return-venue\.pw\.mjs/);
  assert.deepEqual(walksFor(['packages/i18n/src/index.ts'], walks), ['next-front-return-venue.pw.mjs', 'next-front-venue.pw.mjs']);
});
