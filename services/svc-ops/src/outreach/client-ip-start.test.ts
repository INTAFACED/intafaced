import { describe, expect, it } from 'vitest';
import { assertIntakeProxyTrusted } from './client-ip.js';

describe('public intake start-up behind the edge', () => {
  it('intake refuses to start behind the edge with no trusted proxy CIDR', () => {
    for (const cidrs of [undefined, '', '  ']) {
      expect(() => assertIntakeProxyTrusted('{"founders":[]}', cidrs)).toThrow('ops.crm.trusted_proxy_unconfigured');
    }
    expect(() => assertIntakeProxyTrusted('{"founders":[]}', '172.30.1.10/32')).not.toThrow();
    // With intake not configured there is nothing public to protect; the console still starts.
    for (const config of [undefined, '', ' ']) expect(() => assertIntakeProxyTrusted(config, undefined)).not.toThrow();
  });
});
