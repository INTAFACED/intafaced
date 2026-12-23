import { describe, expect, it } from 'vitest';
import { privateAddress } from './webhook.js';

describe('webhook targets', () => {
  it('names private addresses', () => {
    for (const ip of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.0.1',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      '2002:5db8:d822::1',
    ])
      expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ['93.184.216.34', '2606:4700::1111', '::ffff:5db8:d822']) expect(privateAddress(ip), ip).toBe(false);
  });
});
