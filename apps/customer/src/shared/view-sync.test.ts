import { describe, expect, it } from 'vitest';
import { uiViewValueSchema, type UiViewValue } from '@intafaced/contracts/ui-view-preferences';
import type { ApiClient } from './api';
import type { Preferences } from './preferences';
import { createViewSync } from './view-sync';

type Sent = { value: UiViewValue; ifVersion: number; clientRequestId: string };

function accountServer(initial?: { version: number; value: UiViewValue }) {
  let version = initial?.version ?? 0;
  let value: UiViewValue | null = initial?.value ?? null;
  const receipts = new Map<string, { fingerprint: string; version: number; value: UiViewValue }>();
  const writes: Sent[] = [];
  const refusals: Array<{ status?: number; code?: string; message?: string }> = [];
  const offline = { on: false };
  const hooks: { afterWrite?: () => void; onRead?: () => void } = {};
  const unreachable = { ok: false as const, reason: 'unreachable' as const, message: 'offline' };
  const api = {
    async query(_module: string, procedure: string, input: { namespace: string }) {
      if (offline.on) return unreachable;
      expect(procedure).toBe('preferences.get');
      const onRead = hooks.onRead;
      hooks.onRead = undefined;
      onRead?.();
      return { ok: true as const, data: { namespace: input.namespace, version, value } };
    },
    async mutate(_module: string, procedure: string, input: Sent & { namespace: string }) {
      if (offline.on) return unreachable;
      expect(procedure).toBe('preferences.set');
      const refusal = refusals.shift();
      if (refusal) return { ok: false as const, reason: 'error' as const, message: refusal.message ?? 'refused', ...refusal };
      expect(uiViewValueSchema.safeParse(input.value).success).toBe(true);
      writes.push({ value: input.value, ifVersion: input.ifVersion, clientRequestId: input.clientRequestId });
      const fingerprint = JSON.stringify([input.value, input.ifVersion]);
      const receipt = receipts.get(input.clientRequestId);
      if (receipt) {
        return receipt.fingerprint === fingerprint
          ? { ok: true as const, data: { namespace: input.namespace, version: receipt.version, value: receipt.value, outcome: 'stored' } }
          : { ok: false as const, reason: 'error' as const, message: 'identity.preferences_idempotency_conflict', status: 409 };
      }
      if (input.ifVersion !== version) {
        return { ok: false as const, reason: 'error' as const, message: 'preferences.version_conflict', status: 409 };
      }
      version += 1;
      value = input.value;
      receipts.set(input.clientRequestId, { fingerprint, version, value });
      const afterWrite = hooks.afterWrite;
      hooks.afterWrite = undefined;
      afterWrite?.();
      return { ok: true as const, data: { namespace: input.namespace, version, value, outcome: 'stored' } };
    },
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  } as unknown as ApiClient;
  return {
    api,
    writes,
    refusals,
    offline,
    hooks,
    record: () => ({ version, value }),
    external(next: UiViewValue) {
      version += 1;
      value = next;
    },
  };
}

function device(start: Partial<Preferences> = {}) {
  let copy = {
    layoutMode: 'pro',
    hideBalances: false,
    displayCurrency: 'USD',
    theme: 'dark',
    activeProfile: 'personal',
    ...start,
  } as Preferences;
  return {
    get: () => copy,
    set: (patch: Partial<Preferences>) => {
      copy = { ...copy, ...patch };
    },
  };
}

function sync(server: ReturnType<typeof accountServer>, phone: ReturnType<typeof device>, userId = 'U-9') {
  return createViewSync({ api: () => server.api, userId, local: phone.get, applyRemote: phone.set });
}


describe('the desk’s display fields on the account view record', () => {
  it('writes accessible colours and the two sounds into the record, sounds as one object, and a second device reads them back', async () => {
    const server = accountServer({ version: 1, value: { theme: 'dark' } });
    const laptop = device({ accessibleColours: false, soundLoading: false, soundTrading: false });
    const view = sync(server, laptop);
    expect(await view.pull()).toBe('synced');
    laptop.set({ accessibleColours: true, soundTrading: true });
    expect(await view.push()).toBe('synced');
    expect(server.record().value).toEqual({ theme: 'dark', accessibleColours: true, sounds: { trading: true } });
    laptop.set({ soundLoading: true });
    expect(await view.push()).toBe('synced');
    expect(server.record().value).toEqual({ theme: 'dark', accessibleColours: true, sounds: { trading: true, loading: true } });

    const phone = device({ accessibleColours: false, soundLoading: false, soundTrading: false });
    expect(await sync(server, phone).pull()).toBe('synced');
    expect(phone.get()).toMatchObject({ accessibleColours: true, soundLoading: true, soundTrading: true });
  });

  it('leaves a sound the account never set as this device has it', async () => {
    const server = accountServer({ version: 2, value: { sounds: { loading: true } } });
    const phone = device({ soundLoading: false, soundTrading: true });
    expect(await sync(server, phone).pull()).toBe('synced');
    expect(phone.get()).toMatchObject({ soundLoading: true, soundTrading: true });
  });

  it('writes the desk’s single keys turned off into the record, and a second device reads them off', async () => {
    const server = accountServer({ version: 1, value: { theme: 'dark' } });
    const laptop = device({ deskKeys: true });
    const view = sync(server, laptop);
    expect(await view.pull()).toBe('synced');
    laptop.set({ deskKeys: false });
    expect(await view.push()).toBe('synced');
    expect(server.record().value).toEqual({ theme: 'dark', deskKeys: false });

    const phone = device({ deskKeys: true });
    expect(await sync(server, phone).pull()).toBe('synced');
    expect(phone.get()).toMatchObject({ deskKeys: false });
  });
});
