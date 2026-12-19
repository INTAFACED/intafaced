import { useCallback, useRef, useState } from 'react';
import { useEventListener, useWhenSet } from '../../shared/outside';
import { registerHint } from './shortcuts';
import { useUi } from './ui';

const FIRST_MS = 200;
const NEXT_MS = 50;
const JUST_OPEN_MS = 700;
export const HINT_OUT_MS = 250;
const GAP = 8;

type Hint = { on: HTMLElement; text: string; keys: string | undefined; leaving: boolean };

const textOf = (el: HTMLElement) => el.dataset.hint ?? el.getAttribute('aria-label');

export function Hints() {
  const ui = useUi();
  const [hint, setHint] = useState<Hint | null>(null);
  const shown = useRef<Hint | null>(null);
  const over = useRef<HTMLElement | null>(null);
  const fresh = useRef(false);
  const goneAt = useRef(-Infinity);
  const at = useRef('');
  const opening = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = (next: Hint | null) => {
    if (!next && shown.current) goneAt.current = performance.now();
    shown.current = next;
    setHint(next);
  };
  const hide = (slowly: boolean) => {
    clearTimeout(opening.current);
    const now = shown.current;
    if (!now) return;
    if (!slowly) {
      clearTimeout(closing.current);
      show(null);
    } else if (!now.leaving) {
      show({ ...now, leaving: true });
      closing.current = setTimeout(() => show(null), HINT_OUT_MS);
    }
  };
  const open = () => {
    const on = over.current;
    const text = on?.isConnected ? textOf(on) : null;
    if (!on || !text) return;
    clearTimeout(closing.current);
    show({ on, text, keys: on.dataset.hintKeys, leaving: false });
  };

  useEventListener<PointerEvent>(
    document,
    'pointermove',
    (e) => {
      const here = `${e.clientX},${e.clientY}`;
      const moved = here !== at.current;
      at.current = here;
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>('.bx button') : null;
      const now = button && e.pointerType !== 'touch' && textOf(button) ? button : null;
      if (now !== over.current) {
        over.current = now;
        fresh.current = now !== null;
        hide(true);
      }
      if (!now || !moved || (shown.current?.on === now && !shown.current.leaving)) return;
      if (shown.current || performance.now() - goneAt.current < JUST_OPEN_MS) {
        if (!fresh.current) return;
        fresh.current = false;
        clearTimeout(opening.current);
        opening.current = setTimeout(open, NEXT_MS);
      } else {
        clearTimeout(opening.current);
        opening.current = setTimeout(open, FIRST_MS);
      }
    },
    true,
  );
  useEventListener<PointerEvent>(
    document,
    'pointerout',
    (e) => {
      if (e.relatedTarget !== null) return;
      over.current = null;
      hide(true);
    },
    true,
  );
  useEventListener(
    document,
    'pointerdown',
    () => {
      fresh.current = false;
      hide(false);
    },
    true,
  );
  useEventListener(window, 'blur', () => hide(false));
  useEventListener(
    document,
    'scroll',
    (e) => {
      if (shown.current && e.target instanceof Node && e.target.contains(shown.current.on)) hide(true);
    },
    true,
  );
  useWhenSet(true, () =>
    registerHint(() => {
      if (!shown.current || shown.current.leaving) return false;
      hide(false);
      return true;
    }),
  );
  useWhenSet(ui, () => {
    const on = over.current;
    if (!on || (on.isConnected && !on.closest('[inert], [aria-hidden="true"]'))) return;
    over.current = null;
    hide(false);
  });

  const place = useCallback((el: HTMLDivElement | null) => {
    const on = shown.current?.on;
    if (!el || !on) return;
    const button = on.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    const above = button.top - own.height - GAP;
    const left = button.left + (button.width - own.width) / 2;
    el.style.insetBlockStart = `${above >= GAP ? above : button.bottom + GAP}px`;
    el.style.insetInlineStart = `${Math.max(GAP, Math.min(left, innerWidth - own.width - GAP))}px`;
  }, []);

  if (!hint) return null;
  return (
    <div className="bx bx-hints" data-system="app" data-palette="titanium">
      <div key={hint.text} ref={place} role="tooltip" className="bx-tip" data-leaving={hint.leaving || undefined}>
        {hint.text} {hint.keys ? <kbd>{hint.keys}</kbd> : null}
      </div>
    </div>
  );
}
