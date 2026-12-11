// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Matrix, type MatrixCell } from './account.js';
import { Field } from './form.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function draw(el: React.ReactElement): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const CHANNELS = [
  { id: 'inbox', label: 'Inbox in the app' },
  { id: 'sms', label: 'Text message' },
];

function Prefs() {
  const [orders, setOrders] = React.useState<Record<string, MatrixCell>>({ inbox: { on: true }, sms: { on: false } });
  return (
    <Matrix
      label="What reaches you, by category"
      channels={CHANNELS}
      rows={[
        { id: 'security', label: 'Security', cells: { inbox: { on: true, locked: true }, sms: { on: false } } },
        { id: 'orders', label: 'Orders and trades', cells: orders },
      ]}
      onChange={(row, channel, next) => row === 'orders' && setOrders((c) => ({ ...c, [channel]: { on: next } }))}
    />
  );
}

describe('the account parts', () => {
  // Catches: a matrix switch losing its "<category>, <channel>" name; J-wallet-02, J-pay-01 and J-identity-06-notices press switches by that exact name.
  it('names each switch by its category and channel, and a locked cell is no switch at all', () => {
    const el = draw(<Prefs />);
    const names = [...el.querySelectorAll('[role="switch"]')].map((s) => s.getAttribute('aria-label'));
    expect(names).toEqual(['Security, Text message', 'Orders and trades, Inbox in the app', 'Orders and trades, Text message']);
    const sms = el.querySelector<HTMLButtonElement>('[aria-label="Orders and trades, Text message"]')!;
    expect(sms.getAttribute('aria-checked')).toBe('false');
    act(() => sms.click());
    expect(sms.getAttribute('aria-checked')).toBe('true');
  });

  // Catches: a field whose name is not its box's label; tests find fields by label ("Key name", "Six-digit code").
  it("labels a field's box with its name", () => {
    const el = draw(<Field name="Key name" defaultValue="" />);
    const box = el.querySelector('input')!;
    expect(el.querySelector(`label[for="${box.id}"]`)?.textContent).toBe('Key name');
  });
});
