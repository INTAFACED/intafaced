import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secretsIn, toldBy } from './logs.mjs';

test('a secret of the machine is known by its name, and what everybody may know is left out', () => {
  const found = secretsIn(
    [
      `DATABASE_URL=${['postgres://svc_a', 'pass%2Fword-of-a@postgres/app'].join(':')}`,
      "S2S_SIGNING_KEY='MC4CAQAwBQYDK2VwBCIEIA'",
      'EDGE_PRINCIPAL_PUBLIC_KEY=MCowBQYDK2VwAyEAabcdefgh',
      'S2S_SIGNING_KID=svc-a.1234567890123456',
      'LOG_LEVEL=info',
    ].join('\n'),
    'svc-a.env',
  );
  assert.deepEqual(
    [...found],
    [
      ['pass/word-of-a', 'the password in DATABASE_URL (svc-a.env)'],
      ['MC4CAQAwBQYDK2VwBCIEIA', 'S2S_SIGNING_KEY (svc-a.env)'],
    ],
  );
});

test('what somebody typed is found as it is, in an address and inside JSON, and never repeated', () => {
  const values = new Map([
    ['ada@mail.test', 'an e-mail address'],
    ['482913', 'a code'],
    ['a"quoted"word', 'a password'],
  ]);
  assert.deepEqual(toldBy('GET /x?to=ada%40mail.test 200', values), ['an e-mail address']);
  assert.deepEqual(toldBy('{"code":"482913"}', values), ['a code']);
  assert.deepEqual(toldBy('{"body":"a\\"quoted\\"word"}', values), ['a password']);
  assert.deepEqual(toldBy('took 12.482913 ms, 1482913 rows, id 0x482913', values), []);
  assert.deepEqual(toldBy(`Bearer ${['eyJhbGciOiJFZERTQSJ9', 'eyJzdWIiOiIxMjM0NTYifQ', 'c2lnbmF0dXJlLXNpZ25hdHVyZQ'].join('.')}`, values), [
    'a signed pass of somebody',
  ]);
});
