import { describe, expect, it } from 'vitest';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { callerIpFromUpgrade, publicCallerIp } from './caller-ip.js';



describe('callerIpFromUpgrade', () => {
  function req(opts: { forwarded?: string; real?: string; remote?: string }): IncomingMessage {
    const socket = new Socket();
    Object.defineProperty(socket, 'remoteAddress', { value: opts.remote });
    const headers: Record<string, string> = {};
    if (opts.forwarded !== undefined) headers['x-forwarded-for'] = opts.forwarded;
    if (opts.real !== undefined) headers['x-real-ip'] = opts.real;
    return { headers, socket } as IncomingMessage;
  }

  it('uses the TCP peer and ignores a client-supplied forwarded hop', () => {
    expect(callerIpFromUpgrade(req({ forwarded: '203.0.113.10, 198.51.100.1', remote: '10.0.0.1' }))).toBe('10.0.0.1');
    expect(callerIpFromUpgrade(req({ real: '203.0.113.10', remote: '10.0.0.1' }))).toBe('10.0.0.1');
    expect(callerIpFromUpgrade(req({ remote: '203.0.113.10' }))).toBe('203.0.113.10');
    expect(callerIpFromUpgrade(req({ forwarded: '203.0.113.10', remote: '::ffff:198.51.100.9' }))).toBe('198.51.100.9');
    expect(callerIpFromUpgrade(req({}))).toBeNull();
  });

  it('behind a stated proxy, reads the caller from its forwarded hop and nothing else (#11027)', () => {
    const front = ['127.0.0.1'];
    expect(publicCallerIp(req({ forwarded: '203.0.113.10', remote: '127.0.0.1' }), front)).toBe('203.0.113.10');
    expect(publicCallerIp(req({ forwarded: '198.51.100.7', remote: '127.0.0.1' }), front)).toBe('198.51.100.7');
    expect(publicCallerIp(req({ forwarded: '203.0.113.10, 127.0.0.1', remote: '127.0.0.1' }), front)).toBe('203.0.113.10');
    expect(publicCallerIp(req({ forwarded: '192.0.2.1, 203.0.113.10', remote: '127.0.0.1' }), front)).toBe('203.0.113.10');
    expect(publicCallerIp(req({ forwarded: '203.0.113.10', remote: '10.0.0.1' }), front)).toBe('10.0.0.1');
    expect(publicCallerIp(req({ forwarded: '203.0.113.10', remote: '127.0.0.1' }), [])).toBe('127.0.0.1');
    expect(publicCallerIp(req({ forwarded: 'not-an-ip', remote: '127.0.0.1' }), front)).toBe('127.0.0.1');
    expect(publicCallerIp(req({ remote: '::ffff:127.0.0.1' }), front)).toBe('127.0.0.1');
  });
});
