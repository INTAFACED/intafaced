import { describe, expect, it } from 'vitest';
import { privateAddress, webhookTargetProblem } from './webhook.js';

// The status-page guard refuses every block the alerts guard refuses.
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
