/**
 * Honesty pin — ticket+KB loop is not observed in a live compose env.
 *
 * Proven in unit tests + migrations. Compose `svc-support` health is the
 * generic `/health` liveness alias, not a ticket create + KB search probe.
 * `/ready` must refuse to claim the loop was observed live.
 */
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';

function supportServiceBlock(source: string): string {
  return composeServiceBlock(source, 'svc-support');
}

describe('ticket+KB loop is not observed in a live compose env', () => {
  it('returns the svc-support block when that block is last in the file', () => {
    const block = ['  svc-support:', '    environment:', '      SERVICE_NAME: svc-support', '    healthcheck: *healthcheck', ''].join('\n');
    const source = `services:\n  svc-edge:\n    image: edge\n${block}`;
    expect(supportServiceBlock(source)).toBe(block);
  });

  it('stops before a later service and keeps a line that starts with Z', () => {
    const block = [
      '  svc-support:',
      '    environment:',
      '      SERVICE_NAME: svc-support',
      '      Z_NOT_A_SERVICE_KEY: kept',
      '    healthcheck: *healthcheck',
      '',
    ].join('\n');
    const source = `${block}  svc-market:\n    image: market\n`;
    expect(supportServiceBlock(source)).toBe(block);
  });
});
