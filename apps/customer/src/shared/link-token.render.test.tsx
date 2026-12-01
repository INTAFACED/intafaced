// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useLinkToken } from './link-token';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const seen: string[] = [];

beforeEach(() => {
  seen.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
});

function Page({ from, given }: { from?: 'search' | 'hash'; given?: string }) {
  seen.push(useLinkToken(from, given));
  return null;
}

it('reads the query token once, then takes it out of the address bar', () => {
  history.replaceState(null, '', '/confirm-email?token=%20abc%20');
  act(() => root.render(<Page />));
  expect(seen[0]).toBe('abc');
  expect(location.pathname + location.search).toBe('/confirm-email');
  act(() => root.render(<Page />));
  expect(seen.every((token) => token === 'abc')).toBe(true);
});

it('reads a fragment token and clears the fragment too', () => {
  history.replaceState(null, '', '/freeze/confirm#token=xyz');
  act(() => root.render(<Page from="hash" />));
  expect(seen[0]).toBe('xyz');
  expect(location.href.endsWith('/freeze/confirm')).toBe(true);
});

it('reads nothing when the link carries no token, and leaves a bare address as it is', () => {
  history.replaceState(null, '', '/status/manage');
  act(() => root.render(<Page />));
  expect(seen[0]).toBe('');
  expect(location.pathname).toBe('/status/manage');
});

it('reads the query it is given, and still takes the query out of the address bar', () => {
  history.replaceState(null, '', '/approveAddress?token=other');
  act(() => root.render(<Page given="?token=given" />));
  expect(seen[0]).toBe('given');
  expect(location.pathname + location.search).toBe('/approveAddress');
});
