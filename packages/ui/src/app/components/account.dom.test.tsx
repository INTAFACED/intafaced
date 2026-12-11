// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import * as app from '../index.js';

type Cell = { on: boolean; locked?: boolean } | 'none';
type Parts = {
  Matrix: React.ComponentType<{
    label: string;
    channels: readonly { id: string; label: string }[];
    rows: readonly { id: string; label: string; cells: Readonly<Record<string, Cell>> }[];
    onChange: (row: string, channel: string, next: boolean) => void;
  }>;
  Field: React.ComponentType<{ name: React.ReactNode; defaultValue?: string }>;
};
const parts = app as unknown as Partial<Parts>;
const Matrix: Parts['Matrix'] = (p) => React.createElement(parts.Matrix!, p);
const Field: Parts['Field'] = (p) => React.createElement(parts.Field!, p);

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
  const [orders, setOrders] = React.useState<Record<string, Cell>>({ inbox: { on: true }, sms: { on: false } });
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
    expect(parts.Matrix, 'the APP system exports Matrix').toBeTypeOf('function');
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
    expect(parts.Field, 'the APP system exports Field').toBeTypeOf('function');
    const el = draw(<Field name="Key name" defaultValue="" />);
    const box = el.querySelector('input')!;
    expect(el.querySelector(`label[for="${box.id}"]`)?.textContent).toBe('Key name');
  });
});
