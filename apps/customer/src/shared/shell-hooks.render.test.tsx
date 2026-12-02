// @vitest-environment happy-dom
import { act, useRef, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCommittedRef } from './committed-ref';
import { useDocumentTitle } from './document-title';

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

function Titled({ title }: { title: string }) {
  useDocumentTitle(title);
  return null;
}

it('keeps the tab title at the one the part names', () => {
  act(() => root.render(<Titled title="Home · INTAFACED" />));
  expect(document.title).toBe('Home · INTAFACED');
  act(() => root.render(<Titled title="Pay · INTAFACED" />));
  expect(document.title).toBe('Pay · INTAFACED');
});

function Panel({ keys, label }: { keys: RefObject<(() => string) | null>; label: string }) {
  useCommittedRef(keys, () => label);
  return null;
}

it("hands the parent the panel's latest handler, and nothing once the panel has gone", () => {
  let keys: RefObject<(() => string) | null> = { current: null };
  function Parent({ open, label }: { open: boolean; label: string }) {
    const ref = useRef<(() => string) | null>(null);
    keys = ref;
    return open ? <Panel keys={ref} label={label} /> : null;
  }
  act(() => root.render(<Parent open label="a" />));
  expect(keys.current?.()).toBe('a');
  act(() => root.render(<Parent open label="b" />));
  expect(keys.current?.()).toBe('b');
  act(() => root.render(<Parent open={false} label="b" />));
  expect(keys.current).toBeNull();
});
