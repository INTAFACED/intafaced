import { useFrame } from '../parts';
import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type HTMLAttributes } from 'react';
import { boxOf, roomOf } from '../../../base/size';
export { ink, studyInk } from './ink';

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
const paths = {
  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  desk: 'M3 4h18v16H3z M9 4v16M16 4v16',
  coin: 'M4 19 9 10l4 4 7-10M15 4h5v5',
  markets: 'M3 20h18M5 16v-6m6 6V4m6 12V8',
  candles: 'M6 3v4m0 8v6M3 7h6v8H3zM17 3v8m0 7v3m-3-10h6v7h-6z',
  money: 'M21 7H5a2 2 0 0 1 0-4h12v4M3 5v14q0 2 2 2h16V7M21 12h-6v4h6',
  search: 'M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0m-2 5 6 6',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  right: 'M9 6l6 6-6 6',
  expand: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  back: 'M21 12H3m8-8-8 8 8 8',
  arrow: 'M3 12h18m-8-8 8 8-8 8',
  minus: 'M4 12h16',
  plus: 'M4 12h16M12 4v16',
  close: 'M5 5l14 14M19 5 5 19',
  star: 'm12 2 3 6.5 7 .9-5.1 4.9 1.3 7-6.2-3.4-6.2 3.4 1.3-7L2 9.4l7-.9z',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h1m-1 7h1m-1 7h1',
  check: 'M4 12l5 5L20 6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 3',
  shield: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6',
  panel: 'M2 4h20v16H2zM15 4v16',
  line: 'M2 18l7-9 4 4 9-9',
  north: 'M5 19 19 5M5 5h14v14',
  history: 'M3 12a9 9 0 1 1 3 7M3 5v7h6M12 7v5l3 2',
  edit: 'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  move: 'M3 8h17l-5-5M21 16H4l5 5',
};
export type IconName = keyof typeof paths;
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

export function Tick({ value }: { value: string }) {
  const last = useRef(value),
    old = last.current;
  useEffect(() => {
    last.current = value;
  }, [value]);
  const up = Number(value.replaceAll(',', '')) > Number(old.replaceAll(',', ''));
  return (
    <span aria-label={value}>
      {[...value].map((v, i) => (
        <span
          key={i + v}
          aria-hidden
          className={v !== old[i] ? 'tick' : ''}
          style={{ '--dir': up ? '2px' : '-2px', '--flash': up ? 'var(--up)' : 'var(--down)' } as React.CSSProperties}
        >
          {v}
        </span>
      ))}
    </span>
  );
}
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
    /** A press counts only where it began beside the window, and when it could already be put away. */ began = useRef(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // A picture takes the place of the window it was opened in.
    const under = kind === 'picture' ? dialog.parentElement!.closest('.window') : null;
    under?.classList.add('beneath');
    // What speaks about the order stands exactly on the order box, never half over its neighbour.
    const stand = () => {
      const ticket = document.querySelector('.boxes .ticket'),
        box = ticket && boxOf(ticket),
        beside = (kind === 'review' || kind === 'drawer') && box && box.width >= 250 && box.height >= 420;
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
    el?.focus();
    return () => {
      under?.classList.remove('beneath');
      window.removeEventListener('resize', resized);
      cancelAnimationFrame(drawn);
      dialog.close();
    };
  }, [kind]);
  return (
    <dialog
      aria-label={title}
      ref={ref}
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
          ref.current.showModal();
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
export const Row = Pair;
export const Key = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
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
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="tip">
      {children}
      <span role="tooltip">{label}</span>
    </span>
  );
}
/** A native popover stays above clipped and detached panels, dismisses on Escape and returns focus. */
export function Popover({ label, children }: { label: string; children: ReactNode }) {
  const id = useId(),
    panel = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        onClick={(e) => {
          const r = boxOf(e.currentTarget),
            el = panel.current!,
            room = roomOf(el.ownerDocument.defaultView!);
          el.style.left = Math.max(4, Math.min(r.x, room.w - 232)) + 'px';
          el.style.top = r.bottom + 4 + 'px';
          if (room.h - r.bottom < 260) {
            el.style.top = 'auto';
            el.style.bottom = room.h - r.top + 4 + 'px';
          } else el.style.bottom = 'auto';
        }}
      >
        {label}
        <Icon name="down" size={12} />
      </button>
      <div className="floating" popover="auto" ref={panel} id={id}>
        {children}
      </div>
    </>
  );
}
export function Menu({ label, items }: { label: string; items: readonly { name: string; choose(): void }[] }) {
  return (
    <Popover label={label}>
      {items.map((item) => (
        <button
          type="button"
          key={item.name}
          onClick={(e) => {
            e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
            item.choose();
          }}
        >
          {item.name}
        </button>
      ))}
    </Popover>
  );
}
