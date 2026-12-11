import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LOCAL_MAIL_TRANSPORT, localMailLine, openIdentityMail } from './local-mail.js';

describe('openIdentityMail', () => {
  const file = path.join(tmpdir(), 'email-outbox.log');

  it('stays unwired in dev and test when no transport is selected', () => {
    expect(openIdentityMail({ appEnv: 'test', transport: undefined, outboxPath: file })).toBeUndefined();
    expect(openIdentityMail({ appEnv: 'dev', transport: '  ', outboxPath: file })).toBeUndefined();
  });




  it('the local outbox sends through no mail vendor and makes no request: the line goes to the file alone', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mail-outbox-'));
    const outbox = path.join(dir, 'email-outbox.log');
    const savedFetch = globalThis.fetch;
    const requests: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requests.push(String(input));
      throw new Error('the local outbox made a request');
    }) as typeof fetch;
    try {
      const mail = openIdentityMail({ appEnv: 'test', transport: LOCAL_MAIL_TRANSPORT, outboxPath: outbox }, globalThis.fetch);
      const message = {
        email: 'a@example.com',
        code: 'tok',
        expiresAt: new Date('2026-10-17T00:00:00.000Z'),
        purpose: 'email-confirm' as const,
      };
      await mail!.send(message);
      expect(readFileSync(outbox, 'utf8')).toBe(localMailLine(message));
    } finally {
      globalThis.fetch = savedFetch;
    }
    expect(requests).toEqual([]);
    const loaded: string[] = [];
    const watched = ['node:http', 'node:https', 'node:net', 'node:tls', 'nodemailer', 'resend', '@sendgrid/mail', 'mailgun.js', 'postmark'];
    for (const name of watched)
      vi.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    vi.resetModules();
    try {
      const fresh = await import('./local-mail.js');
      expect(fresh.openIdentityMail({ appEnv: 'test', transport: LOCAL_MAIL_TRANSPORT, outboxPath: outbox })).toBeDefined();
    } finally {
      for (const name of watched) vi.doUnmock(name);
      vi.resetModules();
    }
    expect(loaded).toEqual([]);
  });

});
