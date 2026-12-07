// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { channelBlock, deliveryIntent, NO_DELIVERY_CHOICE, webhookProblem } from './AlertDelivery';
import { TriggerLog } from './TriggerLog';
import type { ChannelRow } from './notify-api';

/** J-charts-desk-10: the per-alert channel choice and what each firing did, as the page shows them. */

const offRows: ChannelRow[] = [
  { channel: 'inapp', configured: true, available: true, reason: null, requires: [], socket: null },
  { channel: 'email', configured: false, available: false, reason: 'channel.not_configured', requires: [], socket: null },
  { channel: 'push', configured: false, available: false, reason: 'channel.not_configured', requires: [], socket: null },
];

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the delivery choice', () => {
  it('helpers: blocks from the service status, the intent sends only ticked channels', () => {
    expect(channelBlock({ status: 'ready', value: offRows }, 'email')).toBe('off');
    expect(
      channelBlock(
        { status: 'ready', value: [{ channel: 'email', configured: true, available: false, reason: null, requires: [], socket: null }] },
        'email',
      ),
    ).toBeNull();
    expect(channelBlock({ status: 'failed' }, 'push')).toBe('unknown');
    expect(deliveryIntent({ email: true, push: false, webhookUrl: '  https://h.example/x ' })).toEqual({
      channels: ['email'],
      webhookUrl: 'https://h.example/x',
    });
    expect(deliveryIntent(NO_DELIVERY_CHOICE)).toEqual({ channels: [] });
    expect(webhookProblem('not a url')).toBe('invalid');
    expect(webhookProblem('ftp://h.example/')).toBe('invalid');
    expect(webhookProblem('')).toBeNull();
  });
});

describe('the trigger history shows where each firing went', () => {
  it('in-app written, email not sent with its reason, never "handed"; webhook attempts with status and cause', () => {
    const page = {
      retentionDays: 7,
      items: [
        {
          alertId: '11111111-1111-4111-8111-111111111111',
          seq: 1,
          marketId: 'm1',
          condition: 'greater_than' as const,
          targetPrice: '100',
          markPrice: '101',
          firedAt: '2026-11-14T04:00:00.000Z',
          notificationId: '22222222-2222-4222-8222-222222222222',
          deliveries: [
            {
              channel: 'email' as const,
              status: 'refused' as const,
              attempts: 0,
              attemptedAt: null,
              acceptedAt: null,
              refusalCode: 'channel.not_configured',
            },
            {
              channel: 'inapp' as const,
              status: 'accepted' as const,
              attempts: 1,
              attemptedAt: '2026-11-14T04:00:00.000Z',
              acceptedAt: '2026-11-14T04:00:00.000Z',
              refusalCode: null,
            },
          ],
          webhook: {
            status: 'failed' as const,
            nextAttemptAt: null,
            attempts: [
              { n: 1, at: '2026-11-14T04:00:00.000Z', status: 503, cause: 'unavailable' as const, durationMs: 3 },
              { n: 2, at: '2026-11-14T04:00:05.000Z', status: 503, cause: 'unavailable' as const, durationMs: 3 },
            ],
          },
        },
      ],
    };
    act(() => root.render(<TriggerLog state={{ status: 'ready', page }} onRetry={() => undefined} marketLabel={() => 'BTC/USDT'} />));
    const channels = [...host.querySelectorAll('[data-testid="alert-trigger-channel"]')].map((li) => li.getAttribute('data-channel'));
    expect(channels).toEqual(['inapp', 'email']);
    const email = host.querySelector('[data-channel="email"]')!.textContent ?? '';
    expect(email).toContain('Email: not sent.');
    expect(email).toContain('Email needs an email delivery service. It is switched off in this build.');
    expect(email).not.toContain('handed');
    expect(host.querySelector('[data-testid="alert-webhook-state"]')?.textContent).toBe('Webhook: not delivered after 2 attempts.');
    const attempts = [...host.querySelectorAll('[data-testid="alert-webhook-attempt"]')];
    expect(attempts).toHaveLength(2);
    expect(attempts[1]!.textContent).toContain('Attempt 2');
    expect(attempts[1]!.textContent).toContain('HTTP 503');
    expect(attempts[1]!.textContent).toContain('could not take it right now (a 5xx error)');
  });
});
