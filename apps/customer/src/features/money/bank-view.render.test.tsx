// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../session';
import { useBankView } from './bank-context';

const session = { api: { canWrite: () => true }, userId: 'user-1' };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const handlers: Array<() => boolean> = [];
  let bump = () => {};
  function Room() {
    const [, setTick] = useState(0);
    bump = () => setTick((n) => n + 1);
    handlers.push(useBankView());
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const liveApi = { canWrite: () => session.api.canWrite() };
  let renderedUserId = session.userId;
  const draw = () => {
    renderedUserId = session.userId;
    root.render(
      <TestSessionProvider value={{ api: liveApi, userId: session.userId }}>
        <Room />
      </TestSessionProvider>,
    );
  };
  act(draw);
  return {
    handlers,
    rerender: () =>
      act(() => {
        if (session.userId !== renderedUserId) draw();
        else bump();
      }),
    unmount: () => act(() => root.unmount()),
  };
}

describe('useBankView: a handler retires with its view, not its render', () => {
  it("still acts after the room re-renders for something else, as the lost-card report's reload must", () => {
    const room = mount();
    const first = room.handlers[0]!;
    expect(first()).toBe(true);
    room.rerender();
    room.rerender();
    expect(room.handlers.length).toBeGreaterThan(1);
    expect(first()).toBe(true);
    room.unmount();
    expect(first()).toBe(false);
  });

  it('retires once the person or the page changes', () => {
    const room = mount();
    const first = room.handlers[0]!;
    session.userId = 'user-2';
    try {
      room.rerender();
      expect(first()).toBe(false);
      expect(room.handlers.at(-1)!()).toBe(true);
    } finally {
      session.userId = 'user-1';
    }
    room.rerender();
    const before = room.handlers.at(-1)!;
    history.pushState(null, '', '/bank/elsewhere');
    try {
      expect(before()).toBe(false);
      room.rerender();
      expect(before()).toBe(false);
    } finally {
      history.back();
    }
    room.unmount();
  });

  it('retires once the session can no longer write', () => {
    const room = mount();
    const first = room.handlers[0]!;
    const was = session.api.canWrite;
    session.api.canWrite = () => false;
    try {
      expect(first()).toBe(false);
    } finally {
      session.api.canWrite = was;
    }
    room.unmount();
  });
});
