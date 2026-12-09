// @vitest-environment happy-dom
import { act } from 'react';
import { type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRecoveryKey, signWithRecoveryKey } from '../account';

// TEST data only. The heir's claim room (RC-identity-08, J-identity-05 #7): what `bank.recovery.estates` answers decides
// the room; each pasted key signs the claim text in the browser, and only after the text is checked to name this account,
// this person and this claim. Only public halves and signatures are sent.
const HEIR = '72222222-2222-4222-8222-222222222222';
const world = vi.hoisted(() => ({
  estates: null as unknown,
  mutate: [] as unknown[],
  asked: [] as Array<{ kind: string; procedure: string; input: unknown }>,
}));
const api = {
  query: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'query', procedure, input });
    return Promise.resolve(world.estates);
  },
  mutate: (_service: string, procedure: string, input: unknown) => {
    world.asked.push({ kind: 'mutate', procedure, input });
    return Promise.resolve(world.mutate.shift());
  },
  call(
    this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
    record: { kind: string; module: string; path: string; output: unknown },
    input?: unknown,
    opts?: unknown,
  ) {
    // tooling/codemod/call-records: a call by its record reaches this double's own query or mutate, as the client sends it.
    return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
      record.module,
      record.path,
      input,
      record.output,
      opts,
    ]);
  },
};
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ userId: HEIR, api }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.asked = [];
  world.mutate = [];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('recovery claim helpers', () => {
  it('a P-256 key made before the hybrid pair still reads and signs as it did', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const body = btoa(JSON.stringify({ d: jwk.d, x: jwk.x, y: jwk.y }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const read = readRecoveryKey(`INTAFACED-RECOVERY-KEY-1.${body}`);
    expect(read?.publicKey).toEqual({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y });
    const signed = await signWithRecoveryKey(read!, 'hello');
    expect(signed.signature).toMatch(/^[A-Za-z0-9_-]{86}$/);
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.publicKey,
      Uint8Array.from(atob((signed.signature as string).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      new TextEncoder().encode('hello'),
    );
    expect(ok).toBe(true);
  });
});
