/**
 * The deployed outreach overlay gives each public caller its own abuse key (#12764).
 *
 * Every public enquiry reaches svc-ops through the edge, so the socket peer svc-ops sees is the edge. With an empty
 * trusted-proxy list every caller hashed to the edge's address and shared one 30-a-minute budget. The overlay now pins
 * the edge to a fixed address on its own `ops-intake` network, points the edge at svc-ops by an alias that exists on
 * that network alone (so the edge's peer address is always the pinned one), and defaults the trusted list to it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';
import { assertIntakeProxyTrusted, createClientIpResolver } from './client-ip.js';

const OVERLAY = readFileSync(resolve(import.meta.dirname, '../../../../docker-compose.outreach.yml'), 'utf8');
const edge = composeServiceBlock(OVERLAY, 'svc-edge');
const ops = composeServiceBlock(OVERLAY, 'svc-ops');

/** What compose interpolates for OPS_TRUSTED_PROXY_CIDRS when the operator sets nothing. */
function deployedDefault(): string {
  const m = /^\s+OPS_TRUSTED_PROXY_CIDRS:\s*\$\{OPS_TRUSTED_PROXY_CIDRS:-([^}]*)\}\s*$/m.exec(ops);
  if (!m) throw new Error('svc-ops must default OPS_TRUSTED_PROXY_CIDRS in the overlay');
  return m[1]!;
}

/** The edge's fixed address on ops-intake, the only socket peer svc-ops sees for public enquiries. */
function edgeIntakeAddress(): string {
  const m = /^\s{6}ops-intake:\s*\n\s{8}ipv4_address:\s*([0-9.]+)\s*$/m.exec(edge);
  if (!m) throw new Error('svc-edge must hold a fixed ipv4_address on ops-intake');
  return m[1]!;
}

const abuseKey = (ip: string) => createHash('sha256').update(ip).digest('hex');

describe('outreach overlay: one abuse key per public caller behind the edge (#12764)', () => {
  it('two callers through the edge get two different abuse keys under the deployed default', () => {
    const resolveClientIp = createClientIpResolver(deployedDefault());
    const peer = edgeIntakeAddress();
    const a = abuseKey(resolveClientIp(peer, '198.51.100.7'));
    const b = abuseKey(resolveClientIp(peer, '203.0.113.9'));
    expect(a).not.toBe(b);
    expect(a).toBe(abuseKey('198.51.100.7'));
    // Node's dual-stack listener reports the edge as an IPv4-mapped peer (seen on a real compose run of this network).
    expect(resolveClientIp(`::ffff:${peer}`, '203.0.113.9')).toBe('203.0.113.9');
  });

  it('an empty list (main before this fix) would have given both callers the edge’s one key', () => {
    const resolveClientIp = createClientIpResolver('');
    const peer = edgeIntakeAddress();
    expect(resolveClientIp(peer, '198.51.100.7')).toBe(resolveClientIp(peer, '203.0.113.9'));
  });

  it('the edge reaches svc-ops only by the alias that exists on ops-intake alone', () => {
    expect(edge).toMatch(/^\s{6}OPS_URL:\s*http:\/\/svc-ops-intake:4022\s*$/m);
    expect(ops).toMatch(/^\s{6}ops-intake:\s*\n\s{8}aliases:\s*\[svc-ops-intake\]\s*$/m);
    // The pinned address sits outside the network's dynamic range, so svc-ops can never start ahead of it on it.
    expect(OVERLAY).toMatch(/^\s{8}-\s*subnet:\s*172\.30\.1\.0\/24\s*\n\s{10}ip_range:\s*172\.30\.1\.128\/25\s*$/m);
    expect(Number(edgeIntakeAddress().split('.')[3])).toBeLessThan(128);
  });

  it('intake refuses to start behind the edge with no trusted proxy CIDR', () => {
    for (const cidrs of [undefined, '', '  ']) {
      expect(() => assertIntakeProxyTrusted('{"founders":[]}', cidrs)).toThrow('ops.crm.trusted_proxy_unconfigured');
    }
    expect(() => assertIntakeProxyTrusted('{"founders":[]}', deployedDefault())).not.toThrow();
    // With intake not configured there is nothing public to protect; the console still starts.
    for (const config of [undefined, '', ' ']) expect(() => assertIntakeProxyTrusted(config, undefined)).not.toThrow();
  });
});
