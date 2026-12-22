import * as React from 'react';
import { createPortal } from 'react-dom';

interface ToastPart {
  text: string;
  signed?: { words: string; direction: 'up' | 'down' | 'flat' };
}

export interface ToastOptions {
  title: string;
  subject?: string;
  time?: string;
  lead?: string;
  lines?: readonly (readonly ToastPart[])[];
  description?: string;
  timeout?: number;
  kind?: 'alert';
}

interface Shown extends ToastOptions {
  id: string;
  leaving?: number;
}

interface ToastApi {
  add: (options: ToastOptions) => string;
  close: (id?: string) => void;
}

const ToastContext = React.createContext<ToastApi | null>(null);
const LendContext = React.createContext<((to: ToastApi) => () => void) | null>(null);

function placeStyle(place: number): React.CSSProperties & { '--toast-place': number } {
  return { '--toast-place': place };
}

function PartWords({ text, signed }: ToastPart) {
  const at = signed ? text.indexOf(signed.words) : -1;
  if (!signed || at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="lt-signed" data-direction={signed.direction}>
        {signed.words}
      </span>
      {text.slice(at + signed.words.length)}
    </>
  );
}

function ToastWords({ toast }: { toast: ToastOptions }) {
  const { subject, title, time, lead, lines = [], description } = toast;
  return (
    <div data-part="text">
      <p data-part="title">
        {subject ? <span>{subject} </span> : null}
        {subject || time ? <span>{title}</span> : title}
        {time ? <span data-part="time"> {time}</span> : null}
      </p>
      {lead ? <p data-part="lead">{lead}</p> : null}
      {lines.map((line, at) => (
        <p key={at} data-part="body">
          {line.map((part, i) => (
            <span key={i}>
              <PartWords {...part} />{' '}
            </span>
          ))}
        </p>
      ))}
      {description ? <p data-part="body">{description}</p> : null}
    </div>
  );
}

function ToastItem({
  toast,
  closeLabel,
  onClose,
  held = false,
  place,
  onGone,
}: {
  toast: Shown;
  closeLabel: string;
  onClose: (id: string) => void;
  held?: boolean;
  place?: number;
  onGone?: (id: string) => void;
}) {
  const { id, timeout } = toast;
  const left = React.useRef(timeout ?? 0);
  React.useEffect(() => {
    if (!left.current || held || toast.leaving) return;
    const started = Date.now();
    const timer = setTimeout(() => onClose(id), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(1, left.current - (Date.now() - started));
    };
  }, [id, held, toast.leaving, onClose]);
  return (
    <div
      className="lit-toast"
      data-slot="toast"
      data-kind={toast.kind}
      data-leaving={toast.leaving ? true : undefined}
      onAnimationEnd={(e) => {
        if (e.animationName === 'lit-toast-stack-out') onGone?.(id);
      }}
      style={place === undefined ? undefined : placeStyle(place)}
    >
      <ToastWords toast={toast} />
      <button type="button" data-part="close" aria-label={closeLabel} onClick={() => onClose(id)}>
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

export type ToastProviderProps = {
  children?: React.ReactNode;
  closeLabel: string;
  timeout?: number;
  limit?: number;
  stack?: boolean;
  corner?: ToastCorner;
};

export type ToastCorner = { readonly under: string; readonly beside: string };

const WAY_OUT_BOUND_MS = 1000;
const LOOK_AGAIN_MS = 100;

const KEPT_CLEAR = '[data-toasts-below]';

function startBelowKeptClear(region: HTMLElement): void {
  region.style.removeProperty('--toasts-start');
  const toast = region.querySelector('[data-slot="toast"]')?.getBoundingClientRect();
  if (!toast) return;
  const kept = Array.from(document.querySelectorAll(KEPT_CLEAR), (el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.left < toast.right && toast.left < box.right)
    .sort((a, b) => a.top - b.top);
  for (const box of kept) {
    const { top, bottom } = region.getBoundingClientRect();
    if (box.top < bottom && top < box.bottom) region.style.setProperty('--toasts-start', `${box.bottom}px`);
  }
}

const KEYS = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="option"], [role="menuitem"]';
const BESIDE_A_KEY = 8;
const drawn = (el: Element) => el.getBoundingClientRect();
const takesRoom = (box: DOMRect) => box.width > 0 && box.height > 0;

function firstClearTop({ left, right, top: from, height }: DOMRect, taken: readonly DOMRect[]): number | null {
  let top = from;
  const under = taken.filter((box) => takesRoom(box) && box.left < right && left < box.right).sort((a, b) => a.top - b.top);
  for (const box of under) {
    if (box.top < top + height + BESIDE_A_KEY && top < box.bottom + BESIDE_A_KEY) top = box.bottom + BESIDE_A_KEY;
  }
  return top + height <= window.innerHeight ? top : null;
}

const FAR_DOWN_PX = 192;
const lieOver = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function standInCorner(region: HTMLElement, host: HTMLDialogElement | null, { under, beside }: ToastCorner): void {
  if (region.hasAttribute('data-held')) return;
  const { style } = region;
  const key = document.querySelector(under);
  const { width, height } = drawn(region);
  if (!key || width === 0 || !region.querySelector('[data-slot="toast"]')) {
    style.removeProperty('--toasts-start');
    style.removeProperty('--toasts-end');
    return;
  }
  const wide = document.documentElement.clientWidth;
  const all = (parts: string, within: ParentNode = document) =>
    Array.from(within.querySelectorAll(parts))
      .filter((el) => !region.contains(el))
      .map(drawn)
      .filter(takesRoom);
  const sides = all(beside);
  const kept = [...sides, ...all(KEPT_CLEAR)];
  const clearOfAll = [...kept, ...(host ? [drawn(host)] : all(KEYS))];
  if (style.getPropertyValue('--toasts-end') !== '' && !clearOfAll.some((box) => lieOver(box, drawn(region)))) return;
  const { right, bottom } = drawn(key);
  const from = bottom + BESIDE_A_KEY;
  const wanted = host ? [drawn(host).left - BESIDE_A_KEY, right] : [right];
  const instead = sides.map((box) => box.left - BESIDE_A_KEY).sort((a, b) => b - a);
  const ends = [...new Set([...wanted, ...instead])].filter((end) => end - width >= BESIDE_A_KEY && end <= wide);
  for (const taken of host ? [clearOfAll, [...kept, ...all(KEYS, host)]] : [clearOfAll]) {
    const spots = ends.flatMap((end) => {
      const top = firstClearTop(new DOMRect(end - width, from, width, height), taken);
      return top === null ? [] : [{ end, top }];
    });
    const spot = spots.find(({ top }) => top <= from + FAR_DOWN_PX) ?? spots.sort((a, b) => a.top - b.top)[0];
    if (!spot) continue;
    style.setProperty('--toasts-end', `${Math.round(wide - spot.end)}px`);
    style.setProperty('--toasts-start', `calc(${Math.round(spot.top)}px - 0.65625rem)`);
    return;
  }
}

function topModal(): HTMLDialogElement | null {
  let top: HTMLDialogElement | null = null;
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
    try {
      if (d.matches(':modal')) top = d;
    } catch {
      return null;
    }
  }
  return top;
}

function useModalHost(): HTMLDialogElement | null {
  const [host, setHost] = React.useState<HTMLDialogElement | null>(null);
  React.useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const look = () => setHost(topModal());
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => watch.disconnect();
  }, []);
  return host;
}

export function ToastProvider({ children, closeLabel, timeout = 5000, limit = 3, stack = false, corner }: ToastProviderProps) {
  const name = React.useId();
  const lent = React.useRef<ToastApi | null>(null);
  const lendOuter = React.useContext(LendContext);
  const waits = stack || corner !== undefined;
  const [toasts, setToasts] = React.useState<readonly Shown[]>([]);
  const [open, setOpen] = React.useState(false);
  const region = React.useRef<HTMLDivElement | null>(null);
  const host = useModalHost();
  const place = (el: HTMLElement) => {
    if (corner) standInCorner(el, host, corner);
    else if (!host) startBelowKeptClear(el);
  };
  const latestPlace = React.useRef(place);
  latestPlace.current = place;
  React.useLayoutEffect(() => {
    const el = region.current;
    if (!host || !el?.isConnected || !el.showPopover || el.matches(':popover-open')) return;
    el.showPopover();
    latestPlace.current(el);
  }, [host]);
  const watching = corner !== undefined && toasts.length > 0;
  React.useEffect(() => {
    if (!watching || typeof MutationObserver === 'undefined') return;
    let due: ReturnType<typeof setTimeout> | undefined;
    const watch = new MutationObserver(() => {
      due ??= setTimeout(() => {
        due = undefined;
        if (region.current) latestPlace.current(region.current);
      }, LOOK_AGAIN_MS);
    });
    watch.observe(document.body, { subtree: true, childList: true });
    return () => {
      clearTimeout(due);
      watch.disconnect();
    };
  }, [watching, host]);
  const next = React.useRef(0);
  const closes = React.useRef(0);
  const wayOut = React.useRef(new Set<ReturnType<typeof setTimeout>>());
  React.useEffect(() => {
    const pending = wayOut.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  const remove = React.useCallback((id?: string) => setToasts((now) => (id === undefined ? [] : now.filter((t) => t.id !== id))), []);
  const close = React.useCallback(
    (id?: string) => {
      if (!stack) return remove(id);
      const out = region.current?.querySelector<HTMLElement>('[data-slot="toast"]');
      const way = out ? getComputedStyle(out).getPropertyValue('--toast-out').trim() : '';
      if (way === '' || /^0m?s$/.test(way)) return remove(id);
      closes.current += 1;
      const mark = closes.current;
      setToasts((now) => now.map((t) => (!t.leaving && (id === undefined || t.id === id) ? { ...t, leaving: mark } : t)));
      const timer = setTimeout(() => {
        wayOut.current.delete(timer);
        setToasts((now) => now.filter((t) => t.leaving !== mark));
      }, WAY_OUT_BOUND_MS);
      wayOut.current.add(timer);
    },
    [stack, remove],
  );
  const api = React.useMemo<ToastApi>(
    () => ({
      add: (options) => {
        if (lent.current) return lent.current.add(options);
        next.current += 1;
        const id = `toast-${name}-${next.current}`;
        setToasts((now) => {
          const added: Shown = { timeout, ...options, id };
          const staying = [...now.filter((t) => !t.leaving), added].slice(-limit);
          return [...now, added].filter((t) => t.leaving || staying.includes(t));
        });
        return id;
      },
      close: (id) => {
        lent.current?.close(id);
        close(id);
      },
    }),
    [timeout, limit, close, name],
  );
  const lend = React.useCallback((to: ToastApi) => {
    lent.current = to;
    return () => {
      if (lent.current === to) lent.current = null;
    };
  }, []);
  const takesOver = corner !== undefined;
  React.useEffect(() => (takesOver ? lendOuter?.(api) : undefined), [takesOver, lendOuter, api]);
  const shown = (
    <div
      className="lit-toasts"
      role={host ? undefined : 'status'}
      aria-live="polite"
      data-slot="toast-region"
      data-stack={stack || undefined}
      data-open={(stack && open) || undefined}
      data-corner={corner ? '' : undefined}
      data-held={(corner && open) || undefined}
      ref={(el) => {
        region.current = el;
        if (el) place(el);
      }}
      popover={host ? 'manual' : undefined}
      onPointerEnter={waits ? () => setOpen(true) : undefined}
      onPointerLeave={waits ? () => setOpen(false) : undefined}
      onFocus={waits ? () => setOpen(true) : undefined}
      onBlur={waits ? (e) => setOpen(e.relatedTarget instanceof Node && (region.current?.contains(e.relatedTarget) ?? false)) : undefined}
    >
      {toasts.map((t, i) => (
        <ToastItem
          key={t.id}
          toast={t}
          closeLabel={closeLabel}
          onClose={close}
          held={waits && open}
          onGone={remove}
          place={stack ? toasts.slice(i + 1).filter((one) => !one.leaving).length : undefined}
        />
      ))}
    </div>
  );
  return (
    <LendContext.Provider value={lend}>
      <ToastContext.Provider value={api}>
        {children}
        {host ? createPortal(shown, host) : shown}
      </ToastContext.Provider>
    </LendContext.Provider>
  );
}

export function useToastIfAny(): ToastApi | null {
  return React.useContext(ToastContext);
}

export function useToast(): ToastApi {
  const api = React.useContext(ToastContext);
  if (!api) throw new Error('useToast needs a ToastProvider above it (@intafaced/ui/lit)');
  return api;
}
