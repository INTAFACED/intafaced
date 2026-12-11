import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const toml = readFileSync(new URL('../../.gitleaks.toml', import.meta.url), 'utf8');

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
