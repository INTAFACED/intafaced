// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLinkToken } from './link-token';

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
  history.replaceState(null, '', '/');
});

function Probe({ search }: { search?: string }) {
  const token = useLinkToken(search);
  return <p>{token || 'none'}</p>;
}

describe('useLinkToken', () => {
  it('reads the token once and takes the query out of the address bar', () => {
    history.replaceState(null, '', '/approveAddress?token=%20abc%20');
    act(() => root.render(<Probe />));
    expect(host.textContent).toBe('abc');
    expect(location.pathname).toBe('/approveAddress');
    expect(location.search).toBe('');
    act(() => root.render(<Probe />));
    expect(host.textContent).toBe('abc');
  });

  it('reads the search it is given, and leaves an address with no query as it is', () => {
    history.replaceState(null, '', '/approveAddress');
    act(() => root.render(<Probe search="?token=given" />));
    expect(host.textContent).toBe('given');
    expect(location.pathname).toBe('/approveAddress');
  });

  it('is empty when the link carried no token', () => {
    history.replaceState(null, '', '/approveAddress?other=1');
    act(() => root.render(<Probe />));
    expect(host.textContent).toBe('none');
    expect(location.search).toBe('');
  });
});
