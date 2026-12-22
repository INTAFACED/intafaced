import { Component, Suspense, type ReactNode } from 'react';
import { retryFailedRooms } from '../shared/lazy-room';
import { useEventListener, useWhenSet } from '../shared/outside';

const HELD_KEYS = new Set('Backspace Delete Enter Tab ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown Dead'.split(' '));
const CHARACTER_KEYS = /^(?:Key|Digit)/;
const UNDO_KEYS = new Set('xyz');
const page = typeof document === 'undefined' ? null : document;

type Edit = (text: string) => string;

function stop(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}

function HoldInput({ onType, onCancel }: { onType?: (edit: Edit) => void; onCancel: () => void }) {
  useEventListener<KeyboardEvent>(
    page,
    'keydown',
    (event) => {
      const { key, isComposing, altKey } = event;
      const command = event.metaKey || event.ctrlKey;
      if (key === 'Escape' || (command && !altKey && key.toLowerCase() === 'k')) {
        stop(event);
        if (!event.repeat) onCancel();
        return;
      }
      const character = key.length === 1 || CHARACTER_KEYS.test(event.code);
      if (isComposing || (character ? command && !UNDO_KEYS.has(key.toLowerCase()) : !HELD_KEYS.has(key))) return;
      stop(event);
      if (command || altKey) return;
      if (key.length === 1) onType?.((text) => text + key);
      else if (key === 'Backspace') onType?.((text) => text.slice(0, -1));
    },
    true,
  );
  useEventListener<ClipboardEvent>(
    page,
    'paste',
    (event) => {
      stop(event);
      onType?.((text) => text + (event.clipboardData?.getData('text/plain') ?? '').trim());
    },
    true,
  );
  return null;
}

function Arrived({ tell }: { tell: () => void }) {
  useWhenSet(true, tell);
  return null;
}

class LoadGuard extends Component<
  { onFail: () => void; children: (arrived: () => void) => ReactNode },
  { failure: { error: unknown } | null }
> {
  override state: { failure: { error: unknown } | null } = { failure: null };
  arrived = false;
  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } };
  }
  override componentDidCatch() {
    retryFailedRooms();
    this.props.onFail();
  }
  override render() {
    const { failure } = this.state;
    if (!failure)
      return this.props.children(() => {
        this.arrived = true;
      });
    if (this.arrived) throw failure.error;
    return null;
  }
}

export function HeldWhileLoading({
  onType,
  onCancel,
  onFail,
  children,
}: {
  onType?: (edit: Edit) => void;
  onCancel: () => void;
  onFail: () => void;
  children: ReactNode;
}) {
  return (
    <LoadGuard onFail={onFail}>
      {(arrived) => (
        <Suspense fallback={<HoldInput onType={onType} onCancel={onCancel} />}>
          {children}
          <Arrived tell={arrived} />
        </Suspense>
      )}
    </LoadGuard>
  );
}
