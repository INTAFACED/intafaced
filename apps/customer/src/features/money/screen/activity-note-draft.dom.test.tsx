// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TestSessionProvider, type TestSessionValue } from '../../session';
import { ActivityNoteField } from './ActivityNoteField';

const typeNote = (field: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });

// Catches: following a coin from Activity loses the note, or restores it for another record or another session.
it('keeps an unsaved desktop note with the same entry and client only', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const call = vi.fn();
  const open = (id: string, note: string | null = null, session: TestSessionValue = { userId: 'u' }) =>
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <ActivityNoteField key={id} id={id} note={note} onSaved={vi.fn()} keepDraft />
        </TestSessionProvider>,
      ),
    );
  const field = () => host.querySelector('input')!;
  try {
    open('eth');
    typeNote(field(), 'Review ETH stop');
    open('btc');
    expect(field().value).toBe('');
    open('eth');
    expect(field().value).toBe('Review ETH stop');
    open('eth', null, { userId: 'u', session: { subAccountId: 'second' } });
    expect(field().value).toBe('');
    open('eth', null, { userId: 'u', profiles: { active: 'business:1' } });
    expect(field().value).toBe('');
    open('eth');
    expect(field().value).toBe('Review ETH stop');
    open('eth', null, { userId: 'other', api: { call } });
    expect(field().value).toBe('');
    open('btc');
    open('eth', null, { userId: 'other', api: { call } });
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

// Catches: a late read leaves the note blank, or an older save overwrites a newer edit back to the original text.
it('shows a late saved note and keeps typing that happened after pressing Save', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const field = () => host.querySelector('input')!;
  const saved = vi.fn();
  let finish!: () => void;
  const call = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, data: { text: 'First edit' } });
      }),
  );
  const show = (note: string | null) =>
    act(() =>
      root.render(
        <TestSessionProvider value={{ userId: 'u', api: { call } }}>
          <ActivityNoteField id="eth" note={note} onSaved={saved} keepDraft />
        </TestSessionProvider>,
      ),
    );
  try {
    show(null);
    show('Original');
    expect(field().value).toBe('Original');
    typeNote(field(), 'First edit');
    act(() => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
    });
    typeNote(field(), 'Original');
    await act(async () => finish());
    expect(saved).toHaveBeenCalledWith('eth', 'First edit');
    expect(field().value).toBe('Original');
    expect(host.querySelector('[role=status]')!.textContent).not.toContain('Note saved');
    expect(call).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

// Catches: on Back, a late read of the original note turns a retry into a second write.
it('uses the original command for a retry after the saved note loads', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const call = vi.fn().mockResolvedValue({ ok: false, reason: 'uncertain' });
  let show!: (note: string | null | undefined) => void;
  function Entry() {
    const [note, setNote] = useState<string | null | undefined>('Original');
    show = setNote;
    return note === undefined ? null : <ActivityNoteField id="eth" note={note} onSaved={vi.fn()} keepDraft />;
  }
  const submit = () =>
    act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
    });
  try {
    act(() =>
      root.render(
        <TestSessionProvider value={{ userId: 'u', api: { call } }}>
          <Entry />
        </TestSessionProvider>,
      ),
    );
    typeNote(host.querySelector('input')!, 'Updated');
    await submit();
    act(() => show(undefined));
    act(() => show(null));
    act(() => show('Original'));
    expect(host.querySelector('input')!.value).toBe('Updated');
    expect(call).toHaveBeenCalledTimes(1);
    await submit();
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1]).toEqual(call.mock.calls[0]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
