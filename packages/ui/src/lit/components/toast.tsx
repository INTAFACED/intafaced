import * as React from 'react';
import { createPortal } from 'react-dom';

export interface ToastOptions {
  title: string;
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

function placeStyle(place: number): React.CSSProperties & { '--toast-place': number } {
  return { '--toast-place': place };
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
      <div data-part="text">
        <p data-part="title">{toast.title}</p>
        {toast.description ? <p data-part="body">{toast.description}</p> : null}
      </div>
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
};

const WAY_OUT_BOUND_MS = 1000;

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

export function ToastProvider({ children, closeLabel, timeout = 5000, limit = 3, stack = false }: ToastProviderProps) {
  const [toasts, setToasts] = React.useState<readonly Shown[]>([]);
  const [open, setOpen] = React.useState(false);
  const region = React.useRef<HTMLDivElement | null>(null);
  const host = useModalHost();
  React.useLayoutEffect(() => {
    const el = region.current;
    if (!host || !el?.isConnected || !el.showPopover || el.matches(':popover-open')) return;
    el.showPopover();
  }, [host]);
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
        next.current += 1;
        const id = `toast-${next.current}`;
        setToasts((now) => {
          const added: Shown = { timeout, ...options, id };
          const staying = [...now.filter((t) => !t.leaving), added].slice(-limit);
          return [...now, added].filter((t) => t.leaving || staying.includes(t));
        });
        return id;
      },
      close,
    }),
    [timeout, limit, close],
  );
  const shown = (
    <div
      className="lit-toasts"
      role={host ? undefined : 'status'}
      aria-live="polite"
      data-slot="toast-region"
      data-stack={stack || undefined}
      data-open={(stack && open) || undefined}
      ref={(el) => {
        region.current = el;
        if (el && !host) startBelowKeptClear(el);
      }}
      popover={host ? 'manual' : undefined}
      onPointerEnter={stack ? () => setOpen(true) : undefined}
      onPointerLeave={stack ? () => setOpen(false) : undefined}
      onFocus={stack ? () => setOpen(true) : undefined}
      onBlur={stack ? (e) => setOpen(e.relatedTarget instanceof Node && (region.current?.contains(e.relatedTarget) ?? false)) : undefined}
    >
      {toasts.map((t, i) => (
        <ToastItem
          key={t.id}
          toast={t}
          closeLabel={closeLabel}
          onClose={close}
          held={stack && open}
          onGone={remove}
          place={stack ? toasts.slice(i + 1).filter((one) => !one.leaving).length : undefined}
        />
      ))}
    </div>
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      {host ? createPortal(shown, host) : shown}
    </ToastContext.Provider>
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
