import { describe, expect, it } from 'vitest';
import { apiKeyOriginAllowed } from './api-key-origin.js';

describe('apiKeyOriginAllowed', () => {
  it('matches hostnames and full origins; rejects foreign hosts', () => {
    const list = ['app.example.com', 'https://partner.example'];
    expect(apiKeyOriginAllowed(list, 'https://app.example.com')).toBe(true);
    expect(apiKeyOriginAllowed(list, 'https://app.example.com/dashboard')).toBe(true);
    expect(apiKeyOriginAllowed(list, 'https://partner.example')).toBe(true);
    expect(apiKeyOriginAllowed(list, 'https://evil.example')).toBe(false);
    expect(apiKeyOriginAllowed(list, 'https://not-app.example.com')).toBe(false);
  });
});
