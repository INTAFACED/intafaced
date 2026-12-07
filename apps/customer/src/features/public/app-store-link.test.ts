import { describe, expect, it } from 'vitest';
import { appStoreHref } from './app-store-link';

describe('appStoreHref (SP-pages-03)', () => {
  it('never links a value the contract would refuse', () => {
    expect(appStoreHref({ ok: true, appStoreUrl: 'http://apps.apple.com/app' })).toBeNull();
    expect(appStoreHref({ ok: true, appStoreUrl: 'javascript:alert(1)' })).toBeNull();
  });
});
