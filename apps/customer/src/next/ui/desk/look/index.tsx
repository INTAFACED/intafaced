import { useFrame } from '../parts';
import { memo, useEffect, useReducer, useRef, type MouseEvent, type ReactNode, type HTMLAttributes } from 'react';
import { LAYS, layOver } from '../../../base/shut';
import { boxOf } from '../../../base/size';
import { paths, type IconName } from './icons';

export function Pair({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="pair">
      <span>{name}</span>
      <span>{children}</span>
    </div>
  );
}
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  kind = '',
  label,
}: {
  items: readonly T[];
  value: T;
  onChange: (v: T) => void;
  kind?: string;
  label?: string;
}) {
  return (
    <div role="group" aria-label={label} className={'tabs ' + kind}>
      {items.map((x) => (
        <button type="button" aria-pressed={x === value} className={value === x ? 'active' : ''} key={x} onClick={() => onChange(x)}>
          {x}
        </button>
      ))}
    </div>
  );
}
export type { IconName };
export function Icon({ name, size = 15, fill = false }: { name: IconName; size?: number; fill?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Tool({
  name,
  label,
  click,
  active,
  size,
}: {
  name: IconName;
  label: string;
  click: () => void;
  active?: boolean;
  size?: number;
}) {
  return (
    <button type="button" className={'tool' + (active ? ' active' : '')} aria-label={label} title={label} onClick={click}>
      <Icon name={name} size={size} />
    </button>
  );
}

/** So long the digits that changed keep the colour of their way. */
const FLASH_MS = 180;
export const Tick = memo(function Tick({ value }: { value: string }) {
  const last = useRef(value),
    old = last.current,
    [, rests] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    const done = setTimeout(rests, FLASH_MS);
    return () => clearTimeout(done);
  }, [value]);
  const up = Number(value.replaceAll(',', '')) > Number(old.replaceAll(',', ''));
  return (
    <span aria-label={value}>
      {[...value].map((v, i) => (
        <span
          key={i}
          aria-hidden
          className={v !== old[i] ? 'tick' : ''}
          style={{ '--flash': up ? 'var(--up)' : 'var(--down)' } as React.CSSProperties}
        >
          {v}
        </span>
      ))}
    </span>
  );
});
/** The browser gives a press on what lies under a window to the window itself. */
function isBeside(e: MouseEvent<HTMLDialogElement>): boolean {
  if (e.target !== e.currentTarget) return false;
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}
/** One Escape is one step back: the browser may ask two windows that stand on each other in the same press. */
let escaped = 0;
export function Window({
  title,
  children,
  kind = '',
  busy = false,
  stop,
  typed = false,
  beside = true,
  close,
}: {
  title: string;
  children: ReactNode;
  kind?: string;
  /** Something is typed here, so its amounts can be read, also while amounts are hidden. A review always can. */
  typed?: boolean | undefined;
  busy?: boolean;
  /** What Escape and the cross do while an answer is awaited. Never silence. */
  stop?: (() => void) | undefined;
  /** Whether a press beside it puts it away. That press does nothing else: the desk under it never hears of it. */
  beside?: boolean;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    cover = useRef<HTMLDivElement>(null),
    away = useRef<(() => void) | null>(null),
    /** A press counts only where it began beside the window, and when it could already be put away. */ began = useRef(false);
  useEffect(() => {
    const dialog = ref.current!,
      line = dialog.querySelector<HTMLInputElement>('input[role=combobox]'),
      at = line && ([line.selectionStart, line.selectionEnd, line.selectionDirection ?? undefined] as const);
    // Let the native Search dialog land on the field directly instead of focusing the panel first.
    if (kind === 'ink' && line) line.setAttribute('autofocus', '');
    away.current = layOver(dialog, cover.current);
    // A picture takes the place of the window it was opened in.
    const under = kind === 'picture' ? dialog.parentElement!.closest('.window') : null;
    under?.classList.add('beneath');
    // What speaks about the order stands exactly on the order box, never half over its neighbour.
    const stand = () => {
      const ticket = kind === 'review' || kind === 'drawer' ? document.querySelector('.boxes .ticket') : null,
        box = ticket && boxOf(ticket),
        beside = box && box.width >= 250 && box.height >= 420;
      dialog.classList.toggle('onOrder', !!beside);
      // A draft above the ticket uses the ticket's compact or spacious row settings.
      const order = ticket?.querySelector('.orderForm'),
        field = order?.querySelector('.field');
      if (beside && order && field) {
        dialog.style.setProperty('--ticket-gap', getComputedStyle(order).rowGap);
        dialog.style.setProperty('--ticket-field', getComputedStyle(field).height);
      }
      if (beside)
        for (const [k, v] of Object.entries({ '--x': box.left, '--y': box.top, '--w': box.width, '--h': box.height }))
          dialog.style.setProperty(k, v + 'px');
    };
    stand();
    // The desk moves its boxes after it has heard the new size, so the window looks again once that is drawn.
    let drawn = 0;
    const resized = () => {
      stand();
      cancelAnimationFrame(drawn);
      drawn = requestAnimationFrame(() => (drawn = requestAnimationFrame(stand)));
    };
    window.addEventListener('resize', resized);
    const el = dialog.querySelector<HTMLElement>('[data-start], [data-command-focus], input[role=combobox]');
    if (document.activeElement !== el) el?.focus();
    // Safari forgets where somebody writes when that was said before the window opened, and puts the rest of an amount in front of its beginning.
    if (el === line) line?.setSelectionRange(...at!);
    return () => {
      under?.classList.remove('beneath');
      window.removeEventListener('resize', resized);
      cancelAnimationFrame(drawn);
      away.current?.();
    };
  }, [kind]);
  return (
    <>
      {LAYS && (
        <div
          ref={cover}
          popover="manual"
          aria-hidden
          className="windowCover"
          // Whoever writes in the window goes on writing.
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={() => void (began.current = !busy && beside)}
          onClick={() => {
            const closes = began.current && !busy && beside;
            began.current = false;
            if (closes) close();
          }}
        />
      )}
      <dialog
        aria-label={title}
        ref={ref}
        {...(LAYS ? { popover: 'manual' as const, closedby: 'closerequest', 'aria-modal': true } : {})}
        className={'window ' + kind}
        data-open={typed || undefined}
        onCancel={(e) => {
          e.preventDefault();
          if (performance.now() - escaped < 80) return;
          escaped = performance.now();
          if (busy) stop?.();
          else close();
        }}
        // A page may refuse Escape twice; at the third the browser closes the window by itself. While an answer is awaited the window comes
        // back. Otherwise the desk hears that it is gone: if not, everything behind it would stay locked.
        onClose={() => {
          if (!ref.current || ref.current.open) return;
          if (busy) {
            away.current?.();
            away.current = layOver(ref.current, cover.current);
            stop?.();
          } else close();
        }}
        onPointerDown={(e) => void (began.current = !busy && beside && isBeside(e))}
        onClick={(e) => {
          const closes = began.current && !busy && beside && isBeside(e);
          began.current = false;
          if (closes) close();
        }}
      >
        {!kind.includes('ink') && (
          <div className="title">
            <b>{title}</b>
            <i className="grow" />
            {!busy ? <Tool name="close" label="Dismiss" click={close} /> : stop && <Tool name="close" label="Stop" click={stop} />}
          </div>
        )}
        {children}
      </dialog>
    </>
  );
}
export { Field, Leverage } from './Field';

/** The name in a box's head. The frame around the box adds its tabs, its link and its menu. */
export function Named({ children, more = true }: { children?: ReactNode; more?: boolean }) {
  const f = useFrame();
  return f ? (
    <>
      {f.mark}
      {f.tabs ?? children}
      {more && f.menu}
    </>
  ) : (
    <>{children}</>
  );
}
/** The menu of the box, where a head wants it somewhere else. */
export const More = () => <>{useFrame()?.menu}</>;
export function Head({ name, children, ...rest }: HTMLAttributes<HTMLDivElement> & { name?: ReactNode }) {
  return (
    <div {...rest} className={'head ' + (rest.className ?? '')}>
      <Named>{typeof name === 'string' ? <b>{name}</b> : name}</Named>
      {children}
    </div>
  );
}
export function Switch({ label, on, change }: { label: string; on: boolean; change: (on: boolean) => void }) {
  return (
    <label className="spread">
      {label}
      <input role="switch" type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
    </label>
  );
}
export function Drawer({ title, close, typed, children }: { title: string; close: () => void; typed?: boolean; children: ReactNode }) {
  return (
    <Window title={title} close={close} kind="drawer" typed={typed}>
      {children}
    </Window>
  );
}
