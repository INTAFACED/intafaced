// The Gitleaks allowlist in .gitleaks.toml must not let a key through (#10914). Its address regex, `0x` + 40 hex, used to
// match inside any longer 0x value, so a 0x + 64-hex private key passed Gitleaks under any name. Gitleaks matches the
// allowlist regexes against the rule's whole match (`regexTarget = "match"`), so this test builds the match that the
// default generic-api-key rule makes for a planted line and asks every allowlist regex about it. The Gitleaks job in
// .github/workflows/pr-checks.yml runs the same plants through the real binary. Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const toml = readFileSync(new URL('../../.gitleaks.toml', import.meta.url), 'utf8');

/** The `regexes` of the top-level allowlist, as JS regexes. Gitleaks' Go syntax here differs only in a leading `(?i)`. */
function allowlistRegexes() {
  const block = /^regexes = \[\n([\s\S]*?)^\]/m.exec(toml);
  assert.ok(block, '.gitleaks.toml has a top-level allowlist `regexes = [ ... ]`');
  return [...block[1].matchAll(/'''(.*?)'''/g)].map(([, src]) =>
    src.startsWith('(?i)') ? new RegExp(src.slice(4), 'i') : new RegExp(src),
  );
}

const allowedBy = (match) => allowlistRegexes().filter((re) => re.test(match));
const hex = (bytes) => randomBytes(bytes).toString('hex');

test('the allowlist is in match mode, which is why a regex inside a longer value lets the whole finding through', () => {
  assert.match(toml, /^regexTarget = "match"$/m);
});

for (const name of ['privateKey', 'tokenId', 'signerKey']) {
  test(`a 0x + 64-hex value named ${name} is not allowed`, () => {
    const match = `${name}": "0x${hex(32)}"`;
    assert.deepEqual(allowedBy(match).map(String), [], `allowlist regexes that pass ${name}`);
  });
}

test('a 0x + 40-hex address is still allowed', () => {
  assert.ok(allowedBy(`apiToken = "0x${hex(20)}"`).length > 0);
  assert.ok(allowedBy(`apiToken = "0x${hex(20)}`).length > 0, 'an address at the very end of the match');
});
