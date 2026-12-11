/**
 * Public notify actions for notices and alerts.
 * A blank price refuses the alert. The alerts list requires its limit.
 * A public announcement stays empty until real content exists.
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { AlertService } from './alerts/service.js';
import { MemoryAlertStore } from './alerts/store.js';
import type { MarkSource } from './alerts/types.js';
import { NotifyService } from './notify-service.js';
import { createNotifyRouter } from './router.js';
import { MemoryNotifyStore } from './store.js';

const SECRET = 'a-notify-notices-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

function principal(): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['notify:read', 'notify:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

function signed() {
  const raw = encodePrincipal(principal());
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-notices',
  });
}

function darkMarks(): MarkSource {
  return {
    kind: 'dark',
    async quote() {
      return { kind: 'unavailable', reason: 'dark' };
    },
  };
}

describe('watchlist alert', () => {
  it('answers the quota as not set while the cap is blank', async () => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const alerts = new AlertService(new MemoryAlertStore(), darkMarks(), notify);
    const caller = createNotifyRouter(notify, alerts).createCaller(signed());
    expect(await caller.notify.alertQuota()).toEqual({ kind: 'price', used: 0, max: null, burst: null, maxConditions: null });
    await expect(caller.notify.createAlerts({ marketIds: ['BTC-USD'], direction: 'above', targetPrice: '100' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      cause: { code: 'notify.alert_quota_unset' },
    });
  });
});
