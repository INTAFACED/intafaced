/**
 * Toast: a short confirmation that something just happened ("Link copied", "Handle changed"), shown for a moment at the
 * top of the screen and announced politely, so it never interrupts what a screen reader is saying. The app mounts one
 * `ToastProvider` host around every room; a room that keeps its toasts apart (Pay, the trading desk's stack) nests
 * its own inside it. Any part raises one with `useToast().add(...)`, which reaches the nearest provider above it. The
 * live region is in the page before any toast arrives, so the first one is heard too. A toast is never the only place a
 * result is shown: money results go in the room's receipt. Words arrive as props.
 *
 * A `stack` provider (the trading desk's order results) draws its toasts as a stack: the newest in front, each one behind
 * 0.5rem lower and 5% smaller; the pointer or focus on it opens them into a list, and while it is open no toast's time
 * runs. Each comes in and goes out over the kit's 200ms on its medium curve (0 under reduced motion), CSS alone.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';

export interface ToastOptions {
  title: string;
  description?: string;
  /** Milliseconds before it closes. Default: the provider's; 0 keeps it until dismissed. */
  timeout?: number;
}

interface Shown extends ToastOptions {
  id: string;
  /** Going out: still drawn while its way out plays (stack only). The number names the close() that sent it out. */
  leaving?: number;
}

interface ToastApi {
  add: (options: ToastOptions) => string;
  close: (id?: string) => void;
}

const ToastContext = React.createContext<ToastApi | null>(null);

/** A stacked toast's place, 0 in front, for the stylesheet. */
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
  /** Its time does not run (a stack the person has open). */
  held?: boolean;
  /** Its place in a stack, 0 in front. */
  place?: number;
  /** Its way out has played: it is taken out of the page. */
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
  /** The close key's name ("Dismiss"). */
  closeLabel: string;
  /** Milliseconds a toast stays when it does not say. Default 5000. */
  timeout?: number;
  /** Most toasts shown at once; the oldest goes first. Default 3. */
  limit?: number;
  /** Drawn as a stack that opens into a list under the pointer, each toast going out over its way out (see above). */
  stack?: boolean;
};

/**
 * The longest a stacked toast's way out may take, in milliseconds (its --toast-out is the kit's 200ms, or 0). close() also
 * removes a toast once this has passed, so one whose animation never ends (a hidden region, a sheet not loaded) still goes.
 */
const WAY_OUT_BOUND_MS = 1000;

/** The open modal dialog drawn on top (a sheet, a dialog), or null: a modal dialog makes the rest of the page inert. */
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

/**
 * Toasts sit above sheets and dialogs. A modal dialog is drawn in the top layer, over any z-index, and makes the
 * rest of the page inert; so while one is open the region is drawn inside it, as a manual popover shown after it: above
 * the dialog, placed against the window, and its close key pressable. A press anywhere else on a toast reaches the
 * dialog's own keys beneath it. There it is still a polite live region, but not a `status` of the dialog's own: the
 * dialog's statuses are its outcomes.
 */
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
    if (!host || !el?.showPopover || el.matches(':popover-open')) return;
    el.showPopover();
  }, [host]);
  const next = React.useRef(0);
  const closes = React.useRef(0);
  /** The way-out removals still to run, cleared when the provider leaves the page. */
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
      // This close() removes only the toasts it sent out, so one raised during their way out stays.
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
        // A toast on its way out stays until its own way out takes it (onGone, or WAY_OUT_BOUND_MS); the limit counts
        // only the ones staying, the oldest of them going first.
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
      ref={region}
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

/** The nearest provider's toasts, or null where there is none (a part drawn both in and out of a room that has them). */
export function useToastIfAny(): ToastApi | null {
  return React.useContext(ToastContext);
}

/** `const toast = useToast(); toast.add({ title: 'Link copied', timeout: 2000 })`, under a `ToastProvider`. */
export function useToast(): ToastApi {
  const api = React.useContext(ToastContext);
  if (!api) throw new Error('useToast needs a ToastProvider above it (@intafaced/ui/lit)');
  return api;
}
