import { expect, it } from 'vitest';
import { signInFor, wantedPage } from './wanted-page';

// Catches: a founder who signs in at night and lands on the home page, and an address that sends them to somebody else's site after it.
it('leads back to the page of this console that was wanted, and never to another site', () => {
  expect(wantedPage('/bank-ops?alarm=12')).toBe('/bank-ops?alarm=12');
  expect(signInFor('/bank-ops?alarm=12')).toBe('/login?to=%2Fbank-ops%3Falarm%3D12');
  for (const bad of [
    '//evil.example',
    '/\\evil.example',
    'https://evil.example',
    '/a//evil',
    '/?to=//evil.example',
    '/login?to=x',
    '/api/session',
    ['/x'],
    undefined,
    null,
  ])
    expect(wantedPage(bad)).toBe('/');
  expect(signInFor('/')).toBe('/login');
});
