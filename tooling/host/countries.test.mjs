import assert from 'node:assert/strict';
import test from 'node:test';
import { nginx, read } from './countries.mjs';

// Catches: a line of somebody else's list that says more than a country, which nginx would read as a setting.
test('only blocks with a country count, and unknown stays blank', () => {
  const all = read(['1.0.0.0/24,AU', '2001:200::/32,JP', '1.0.1.0/24,', '1.0.4.0/24,ZZ; } evil', 'x/8,DE', '1.0.5.0,DE', ''].join('\n'));
  assert.equal(
    nginx(all, '172.30.0.11'),
    'geo $caller_country {\n  default "";\n  proxy 172.30.0.11;\n  1.0.0.0/24 AU;\n  2001:200::/32 JP;\n}\n',
  );
});
