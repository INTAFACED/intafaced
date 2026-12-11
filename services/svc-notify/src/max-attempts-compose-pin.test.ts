import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';
import * as attemptsModule from './max-delivery-attempts.js';
import { publishedMaxDeliveryAttempts } from './max-delivery-attempts.js';

const COMPOSE = resolve(import.meta.dirname, '../../../docker-compose.apps.yml');
function notifyServiceBlock(source: string): string {
  return composeServiceBlock(source, 'svc-notify');
}

const LINE = /^\s+NOTIFY_MAX_DELIVERY_ATTEMPTS:\s*\$\{NOTIFY_MAX_DELIVERY_ATTEMPTS:-\}\s*$/gm;
const GATEWAY_TIMEOUT = /^\s+NOTIFY_GATEWAY_TIMEOUT_MS:\s*\$\{NOTIFY_GATEWAY_TIMEOUT_MS:-5000\}\s*$/gm;
const SMS_CHARS = /^\s+NOTIFY_SMS_MAX_CHARS:\s*\$\{NOTIFY_SMS_MAX_CHARS:-480\}\s*$/gm;
const VERIFY_TTL = /^\s+NOTIFY_VERIFY_TTL_MINUTES:\s*\$\{NOTIFY_VERIFY_TTL_MINUTES:-\}\s*$/gm;
const FANOUT = /^\s+NOTIFY_FANOUT_ENABLED:\s*\$\{NOTIFY_FANOUT_ENABLED:-true\}\s*$/gm;

describe('compose NOTIFY_MAX_DELIVERY_ATTEMPTS for svc-notify', () => {
  const compose = readFileSync(COMPOSE, 'utf8');
  const block = notifyServiceBlock(compose);

  it('compose svc-notify block is the unique home; attempts is empty pass-through', () => {
    expect(block).toMatch(/SERVICE_NAME:\s*svc-notify/);
    expect(block.match(LINE)).toHaveLength(1);
    expect(block).not.toMatch(/NOTIFY_MAX_DELIVERY_ATTEMPTS:\s*\$\{NOTIFY_MAX_DELIVERY_ATTEMPTS:-3\}/);
    const hits = compose.match(/^\s+NOTIFY_MAX_DELIVERY_ATTEMPTS:/gm) ?? [];
    expect(hits, 'NOTIFY_MAX_DELIVERY_ATTEMPTS must appear once (svc-notify only)').toHaveLength(1);
  });

  it('does not restamp gateway timeout / SMS cap / verify TTL / fanout', () => {
    expect(block.match(GATEWAY_TIMEOUT)).toHaveLength(1);
    expect(block.match(SMS_CHARS)).toHaveLength(1);
    expect(block.match(VERIFY_TTL)).toHaveLength(1);
    expect(block.match(FANOUT)).toHaveLength(1);
  });

  it('the boot helper refuses an unset ceiling with its code and keeps no default to fall back on', () => {
    for (const unset of [undefined, null]) {
      expect(() => publishedMaxDeliveryAttempts(unset)).toThrow(expect.objectContaining({ code: 'notify.max_delivery_attempts_unset' }));
    }
    expect(publishedMaxDeliveryAttempts(4)).toBe(4);
    expect(Object.keys(attemptsModule)).not.toContain('DEFAULT_MAX_DELIVERY_ATTEMPTS');
  });
});

describe('notifyServiceBlock fixtures', () => {
  const attemptsLine = '    NOTIFY_MAX_DELIVERY_ATTEMPTS: ${NOTIFY_MAX_DELIVERY_ATTEMPTS:-}';

  it('matches a svc-notify block that runs to EOF', () => {
    const withNewline = `  svc-notify:\n${attemptsLine}\n`;
    const withoutNewline = `  svc-notify:\n${attemptsLine}`;
    for (const source of [withNewline, withoutNewline]) {
      const block = notifyServiceBlock(source);
      expect(block).toBe(source);
      expect(block.match(LINE)).toHaveLength(1);
    }
  });

  it('does not end the block on a key that starts with Z', () => {
    const source = [
      '  svc-notify:',
      '    SERVICE_NAME: svc-notify',
      '    Z_STILL_IN_BLOCK: kept',
      attemptsLine,
      '  svc-support:',
      '    SERVICE_NAME: svc-support',
      '',
    ].join('\n');
    const block = notifyServiceBlock(source);
    expect(block).toContain('Z_STILL_IN_BLOCK: kept');
    expect(block.match(LINE)).toHaveLength(1);
    expect(block).not.toContain('svc-support');
  });
});
