// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useStoredJournal } from './stored-journal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let mounted = false;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mounted = true;
});
afterEach(() => {
  if (mounted) act(() => root.unmount());
  host.remove();
});
function unmount() {
  act(() => root.unmount());
  mounted = false;
}

type Journal = { name: string };
const first: Journal = { name: 'first' };
const second: Journal = { name: 'second' };

function storage(key: string | null) {
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
}

it('opens each new journal after its commit, and hears another tab write its key or clear storage while it is there', () => {
  const seen: string[] = [];
  function Probe({ journal, storageKey }: { journal: Journal | null; storageKey: string | null }) {
    useStoredJournal(
      journal,
      storageKey,
      (opened) => seen.push(`open:${opened.name}`),
      () => seen.push(`stored:${storageKey}`),
    );
    return null;
  }
  act(() => root.render(<Probe journal={first} storageKey="k1" />));
  act(() => root.render(<Probe journal={first} storageKey="k1" />));
  storage('k1');
  storage('other');
  storage(null);
  act(() => root.render(<Probe journal={second} storageKey="k2" />));
  storage('k1');
  storage('k2');
  act(() => root.render(<Probe journal={null} storageKey={null} />));
  storage('k2');
  unmount();
  storage(null);
  expect(seen).toEqual(['open:first', 'stored:k1', 'stored:k1', 'open:second', 'stored:k2']);
});
