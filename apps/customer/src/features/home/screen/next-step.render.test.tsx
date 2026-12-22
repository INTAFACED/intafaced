// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GetStarted } from './GetStarted';
import { NextStep, NextSteps } from './NextStep';
import { buildSteps, type StepId, type StepStatus } from './started';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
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

const NEW_ACCOUNT: Record<StepId, StepStatus> = { register: 'done', secure: 'todo', deposit: 'todo', trade: 'todo', alert: 'todo' };

function show(statuses: Record<StepId, StepStatus>, connect: ReactNode = null, held = false) {
  const steps = buildSteps(statuses);
  const reads = {
    work: null,
    retry: () => undefined,
    hidden: false,
    backup: { state: 'none' as const, wallet: false, seen: () => undefined },
    notice: { reading: false, latest: null, markets: undefined as never, read: (() => undefined) as never },
    steps,
    onAll: () => undefined,
    connect,
  };
  act(() =>
    root.render(
      <>
        {held ? <NextStep {...reads} /> : <NextSteps {...reads} busiest={null} desk="/trade/spot" />}
        <GetStarted steps={steps} onHide={() => undefined} connect={connect} main />
      </>,
    ),
  );
  const card = host.querySelector('[data-testid="home-next"]');
  const sheet = host.querySelector('[data-testid="home-started"]')!;
  return {
    card: card?.textContent ?? '',
    first: card?.querySelector('li')?.textContent ?? null,
    go: [...sheet.querySelectorAll('.hm-started-actions > *')].map((key) => key.textContent),
    headline: sheet.querySelector('.hm-started-headline')?.textContent ?? null,
    segments: [...sheet.querySelectorAll('.lt-progress-segments > span')].map((s) => s.hasAttribute('data-done')),
    labels: [...sheet.querySelectorAll('.hm-step-labels > li')].map((li) => li.getAttribute('data-done') === 'true'),
  };
}

// Catches: a new empty account's card offered "Your first trade" while the sheet said "Secure your account".
it('J-home-ia-01 #6: a new empty account sees one next step, the same on the card and in Get started, and the first trade only once money is in', () => {
  const seen = show(NEW_ACCOUNT);
  expect(seen.headline).toBe('Secure your account');
  expect(seen.card).toContain('Secure your account');
  expect(seen.card).not.toContain('Your first trade');
  const unfunded = show({ ...NEW_ACCOUNT, secure: 'done', deposit: 'unknown', alert: 'done' });
  expect(unfunded.card).not.toContain('Your first trade');
  expect(unfunded.headline).not.toBe('Make your first trade');
  const funded = show({ ...NEW_ACCOUNT, secure: 'done', deposit: 'done' });
  expect(funded.headline).toBe('Make your first trade');
  expect(funded.card).toContain('Your first trade');
});

// Catches: "4 of 5 done" with the first trade open lit the "First trade" segment and left "Price alert" dark.
it('J-home-ia-01 #6: each segment of the Get started bar shows its own step, matching the labels under it', () => {
  const seen = show({ register: 'done', secure: 'done', deposit: 'done', trade: 'todo', alert: 'done' });
  expect(seen.segments).toEqual([true, true, true, false, true]);
  expect(seen.segments).toEqual(seen.labels);
});

// Catches: without a wallet, Home put "Connect your wallet" first while the sheet said "Secure your account".
it('J-home-ia-01 #6: without a wallet, Home and the sheet both name Connect your wallet; with one, both name the next open step', () => {
  const connect = <a href="/wallet/embedded">Connect your wallet</a>;
  const without = show(NEW_ACCOUNT, connect);
  expect(without.first).toBe('Connect your wallet');
  expect(without.headline).toBe('Connect your wallet');
  expect(without.go).toEqual(['Connect your wallet', 'Later']);
  // An account that holds money draws the wallet in a card of its own, and names no second next step.
  const held = show(NEW_ACCOUNT, connect, true);
  expect(host.querySelector('[data-testid="home-connect"]')?.textContent).toBe('Connect your wallet');
  expect(held.headline).toBe('Connect your wallet');
  expect(held.card).toBe('');
  const connected = show(NEW_ACCOUNT);
  expect(connected.first).toContain('Secure your account');
  expect(connected.headline).toBe('Secure your account');
  expect(connected.go).toEqual(['Start', 'Later']);
});
