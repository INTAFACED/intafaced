import { describe, expect, it } from 'vitest';
import { testAdminUrl } from './index.js';

describe('testAdminUrl', () => {
  it('keeps a test database and points any other at intafaced_test', () => {
    expect(testAdminUrl('postgres://u:p@h:5432/intafaced_test')).toBe('postgres://u:p@h:5432/intafaced_test');
    expect(testAdminUrl('postgres://u:p@h:5432/test')).toBe('postgres://u:p@h:5432/intafaced_test');
    expect(testAdminUrl('')).toBeUndefined();
  });
});
