import { describe, expect, it } from 'vitest';
import { signingHost } from './signing-link';

describe('the signing page host the off page names', () => {
  // Catches: the off page building a URL from sign.<IP address>, which throws and takes the whole room down (the look gate
  // serves the app from 127.0.0.1).
  it('is read as text, so an app served from an IP address still opens', () => {
    expect(() => new URL('http://sign.127.0.0.1:47300/')).toThrow();
    expect(signingHost('http://127.0.0.1:47300')).toBe('sign.127.0.0.1:47300');
    expect(signingHost('https://app.intafaced.com')).toBe('sign.app.intafaced.com');
  });
});
