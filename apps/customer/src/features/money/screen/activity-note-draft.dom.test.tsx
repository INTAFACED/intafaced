// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../session';
import { ActivityNoteField } from './ActivityNoteField';

// Catches: following a coin from Activity loses the note, or restores it for another record or another session.
it('keeps an unsaved desktop note with the same entry and client only', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const call = vi.fn();
  const open = (id: string, note: string | null = null, ownClient = true) =>
    act(() =>
      root.render(
        <TestSessionProvider value={ownClient ? { userId: 'u' } : { userId: 'other', api: { call } }}>
          <ActivityNoteField key={id} id={id} note={note} onSaved={vi.fn()} keepDraft />
        </TestSessionProvider>,
      ),
    );
  const field = () => host.querySelector('input')!;
  try {
    open('eth');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'Review ETH stop');
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    open('btc');
    expect(field().value).toBe('');
    open('eth');
    expect(field().value).toBe('Review ETH stop');
    open('btc');
    open('eth', null, false);
    expect(field().value).toBe('');
    open('btc');
    open('eth', 'New saved value');
    expect(field().value).toBe('New saved value');
    expect(call).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
