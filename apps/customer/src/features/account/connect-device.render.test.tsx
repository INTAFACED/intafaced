// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TEST data only. The desk menu's "Connect mobile device" (J-identity-02 #5 from the trusted side): a phone that signed
// in waits on "Authorise this device"; this dialog lists it, approves it with a step-up, and lists it as connected once
// it is a trusted device.
const USER = '12345678-1234-4234-8234-123456789abc';
const DESK = '11111111-1111-4111-8111-111111111111';
const PHONE = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const world = vi.hoisted(() => ({
  userId: '12345678-1234-4234-8234-123456789abc' as string | null,
  lists: [] as unknown[],
  approveAnswer: { ok: true, data: { approved: true } } as unknown,
  calls: [] as Array<{ path: string; input: unknown }>,
  stepUps: [] as unknown[],
}));
const api = {
  call: (record: { path: string }, input: unknown) => {
    world.calls.push({ path: record.path, input });
    if (record.path === 'trustedDevices.list') return Promise.resolve(world.lists.length > 1 ? world.lists.shift() : world.lists[0]);
    if (record.path === 'trustedDevices.approve') return Promise.resolve(world.approveAnswer);
    return Promise.resolve({ ok: false, reason: 'unavailable', code: 'x', message: 'x' });
  },
};
vi.mock('../session/session', () => ({ useSession: () => ({ userId: world.userId, api }) }));
vi.mock('./security-step-up', () => ({
  confirmWithStepUp: (_api: unknown, begin: unknown, how: unknown) => {
    world.stepUps.push({ begin, how });
    return Promise.resolve({ ok: true, data: { stepUpApprovalId: 'step-up-test-1' } });
  },
}));

import { ConnectDevice } from './ConnectDevice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
async function settleUntil(done: () => boolean) {
  for (let turn = 0; turn < 50 && !done(); turn += 1) await act(async () => {});
}
const device = (id: string, label: string, current = false) => ({
  id,
  label,
  firstSeenAt: '2026-12-07T10:00:00.000Z',
  lastSeenAt: '2026-12-07T10:00:00.000Z',
  trustedUntil: null,
  current,
  newSignIn: false,
});
const list = (devices: unknown[], waiting: unknown[], check: 'on' | 'off' = 'on') => ({ ok: true, data: { check, devices, waiting } });
const waitingPhone = { flowId: FLOW, label: IPHONE, createdAt: '2026-12-07T10:01:00.000Z', expiresAt: '2026-12-07T10:16:00.000Z' };
const dialog = () => document.querySelector<HTMLElement>('[data-testid="connect-device"]')!;
async function open() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<ConnectDevice onClose={() => {}} />));
}
function typeCode(value: string) {
  const field = dialog().querySelector<HTMLInputElement>('input[name="otp"]')!;
  field.value = value;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.userId = USER;
  world.calls = [];
  world.stepUps = [];
  world.approveAnswer = { ok: true, data: { approved: true } };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Connect mobile device', () => {
  it('shows the code that opens sign-in, and says no phone is waiting yet', async () => {
    world.lists = [list([device(DESK, 'Desk browser', true)], [])];
    await open();
    await settleUntil(() => dialog()?.querySelector('[data-testid="connect-device-empty"]') !== null);
    const qr = dialog().querySelector('[data-testid="connect-device-qr"]')!;
    expect(qr.getAttribute('data-value')).toBe(`${location.origin}/login`);
    expect(dialog().querySelector('[data-testid="connect-device-empty"]')!.textContent).toContain('No phone is waiting yet');
    expect(dialog().querySelector('[data-testid="connect-device-connected"]')).toBeNull();
  });

  it('approves a waiting phone with a step-up, then lists it as connected once it is trusted', async () => {
    world.lists = [
      list([device(DESK, 'Desk browser', true)], [waitingPhone]),
      list([device(DESK, 'Desk browser', true), device(PHONE, IPHONE)], []),
    ];
    await open();
    await settleUntil(() => dialog()?.querySelector('[data-testid="connect-device-row"]') !== null);
    const approve = dialog().querySelector<HTMLButtonElement>('[data-testid="connect-device-row"] button')!;
    expect(approve.getAttribute('aria-label')).toBe('Approve Safari on iOS');
    act(() => approve.click());

    // A code that is not six digits is refused before anything is sent.
    typeCode('12');
    await act(async () => dialog().querySelector('form')!.requestSubmit());
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('6-digit code');
    expect(world.calls.some((c) => c.path === 'trustedDevices.approve')).toBe(false);

    typeCode('123456');
    await act(async () => dialog().querySelector('form')!.requestSubmit());
    await settleUntil(() => dialog().querySelector('[data-testid="connect-device-connected"]') !== null);
    expect(world.stepUps).toEqual([
      {
        begin: {
          scope: 'identity.step_up.trusted_device_approve',
          purpose: 'account.trustedDevice.approve',
          target: FLOW,
          fields: { flowId: FLOW },
        },
        how: { totpCode: '123456' },
      },
    ]);
    expect(world.calls.find((c) => c.path === 'trustedDevices.approve')!.input).toEqual({
      flowId: FLOW,
      stepUpApprovalId: 'step-up-test-1',
    });
    expect(dialog().textContent).toContain('Approved. Your phone signs in within a few seconds.');
    expect(dialog().querySelector('[data-testid="connect-device-connected"]')!.textContent).toContain('Safari on iOS');
    expect(dialog().querySelector('[data-testid="connect-device-row"]')).toBeNull();
  });

  it('words a refused approval and keeps the phone waiting', async () => {
    world.lists = [list([device(DESK, 'Desk browser', true)], [waitingPhone])];
    world.approveAnswer = { ok: false, reason: 'refused', code: 'auth.code_expired', message: 'x' };
    await open();
    await settleUntil(() => dialog()?.querySelector('[data-testid="connect-device-row"]') !== null);
    act(() => dialog().querySelector<HTMLButtonElement>('[data-testid="connect-device-row"] button')!.click());
    typeCode('123456');
    await act(async () => dialog().querySelector('form')!.requestSubmit());
    await settleUntil(() => dialog().querySelector('[role="alert"]') !== null);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('That sign-in request has run out. Sign in on your phone again.');
    expect(dialog().querySelector('[data-testid="connect-device-connected"]')).toBeNull();
  });

  it('with the new-device check off, says the phone signs in without approval', async () => {
    world.lists = [list([device(DESK, 'Desk browser', true)], [], 'off')];
    await open();
    await settleUntil(() => dialog()?.querySelector('[data-testid="connect-device-check-off"]') !== null);
    expect(dialog().querySelector('[data-testid="connect-device-empty"]')).toBeNull();
  });

  it('signed out, asks to sign in here first and reads nothing', async () => {
    world.userId = null;
    world.lists = [list([], [])];
    await open();
    expect(dialog().querySelector('[data-testid="connect-device-signed-out"]')).not.toBeNull();
    expect(world.calls).toEqual([]);
  });
});
