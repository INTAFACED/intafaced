import { describe, expect, it } from 'vitest';
import { privateAddress, webhookTargetProblem } from './webhook.js';

describe('status-page webhook private/reserved address guard', () => {
  it('refuses IPv4-translated IPv6, local-use NAT64, and reserved IPv4 blocks', async () => {
    const passed: string[] = [];
    for (const ip of [
      '::ffff:0:127.0.0.1',
      '::ffff:0:169.254.169.254',
      '::ffff:0:10.0.0.1',
      '64:ff9b:1::10.0.0.1',
      '198.51.100.1',
      '203.0.113.1',
    ]) {
      if (privateAddress(ip) !== true) passed.push(ip);
    }
    expect(passed).toEqual([]);
    expect(await webhookTargetProblem('https://[::ffff:0:127.0.0.1]/hook')).toBe('private_address');
    expect(await webhookTargetProblem('https://[::ffff:0:169.254.169.254]/latest/meta-data/')).toBe('private_address');
  });
});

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
