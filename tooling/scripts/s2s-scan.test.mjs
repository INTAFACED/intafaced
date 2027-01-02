import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, countSource, keyless } from '../ci/s2s-scan.mjs';

test('counts hand-signing and ctx.service on code lines only', () => {
  const text = [
    "import { serviceAuthHeadersForBody } from '@intafaced/contracts';",
    '// serviceAuthHeaders( is mentioned in a comment',
    ' * ctx.service in a doc block',
    "const h = serviceAuthHeadersForBody('svc-x', secret, body);",
    "if (ctx.service !== 'svc-bank') throw new Error('no');",
    'const sig = signServiceCallWithBody(a, b, c, d);',
  ].join('\n');
  assert.deepEqual(countSource(text), { sign: 2, caller: 1 });
});

test('a new hand-signed call, a new name check and a new file all fail; equal passes', () => {
  const baseline = { 'services/svc-a/src/x.ts': { sign: 1, caller: 1 } };
  assert.deepEqual(compare({ 'services/svc-a/src/x.ts': { sign: 1, caller: 1 } }, baseline), []);
  assert.match(compare({ 'services/svc-a/src/x.ts': { sign: 2, caller: 1 } }, baseline)[0], /above the baseline of 1/);
  assert.match(compare({ 'services/svc-a/src/x.ts': { sign: 1, caller: 2 } }, baseline)[0], /serviceProcedureFor/);
  assert.match(
    compare({ ...baseline, 'services/svc-b/src/y.ts': { sign: 1, caller: 0 } }, baseline)[0],
    /svc-b\/src\/y\.ts.*above the baseline of 0/,
  );
});

// Catches: a caller that signs with the shared secret alone, which works until the day keys are all that counts.
test('a call to another service carries the key of whoever makes it', () => {
  const ts = (code) => keyless('services/svc-a/src/a.ts', code);
  assert.ok(ts("serviceCallSigner({ service: 'svc-a', audience: 'svc-b', legacySecret, s2s: undefined });"));
  assert.ok(ts('freezeReader({ url, secret, service, s2s: undefined, timeoutMs: 2_000 })'));
  assert.ok(!ts("freezeReader({ url, secret, service, s2s: callerKey(env, 'svc-a') })"));
  assert.ok(!ts('function read(s2s: undefined | Key) {}'));
  const rust = (code) => keyless('crates/svc-a/src/main.rs', code);
  assert.ok(rust('sign: CallSigner::new("svc-a", "svc-b", secret, None),'));
  assert.ok(rust('IdentityClient::new("svc-a", url, &secret, Arc::new(UreqFetch::new()), system_seconds, None)'));
  assert.ok(rust('headers.extend(legacy_headers("svc-a", secret, &body, 0).ok()?);'));
  assert.ok(!rust('CallSigner::new("svc-a", "svc-b", secret, own_key(env)?)'));
  assert.ok(!rust('fn a() {}\n#[cfg(test)]\nmod tests { fn b() { CallSigner::new("svc-a", "svc-b", "x", None); } }'));
});
