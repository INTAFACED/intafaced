import * as React from 'react';
import type { MoneyStatus } from '../contracts.js';
import { asOfIso, formatAsOf, freshnessOf, type AsOf, type Freshness } from '../../components/freshness.js';
import { useFreshnessClock } from '../../components/use-freshness-clock.js';
import {
  blurDecimalValue,
  decimalRefusalWords,
  pastedDecimalValue,
  readTypedDecimal,
  stepValueForKey,
  type DecimalRefusal,
} from '../../components/input-logic.js';
import { draftAfterTyping, keepCaretAfterRefusedKey, useDecimalDraft, type DecimalDraft } from '../../components/decimal-draft.js';
import { stepDecimal } from '../../components/amount-input-logic.js';
import { moveFocusByArrow } from './arrow-focus.js';
import type { DataMarks } from './b2-table.js';

export function EqualChoice({ choices }: { choices: readonly { label: string; onSelect?: () => void; href?: string }[] }) {
  return (
    <div className="lt-equal" data-slot="equal-choice">
      {choices.map((c) =>
        c.href ? (
          <a key={c.label} className="lt-button lt-button-equal" href={c.href}>
            {c.label}
          </a>
        ) : (
          <button key={c.label} type="button" className="lt-button lt-button-equal" onClick={c.onSelect}>
            {c.label}
          </button>
        ),
      )}
    </div>
  );
}

export function Stepper({ labels, current }: { labels: readonly string[]; current: number }) {
  return (
    <ol className="lt-stepper" aria-label={`Step ${current + 1} of ${labels.length}`}>
      {labels.map((l, i) => (
        <li key={l} data-step={i < current ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          {l}
        </li>
      ))}
    </ol>
  );
}

export type SkeletonShape = 'figure' | 'rows' | 'chart' | 'grid' | 'text' | 'form' | 'keys';

export function Skeleton({ shape, busy = true, count: given }: { shape: SkeletonShape; busy?: boolean; count?: number }) {
  const count = given ?? { rows: 5, text: 6, grid: 3, form: 3, keys: 4, figure: 1, chart: 1 }[shape];
  return (
    <div className="lt-ghost" data-ghost={shape} data-busy={busy || undefined} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="lt-ghost-item" />
      ))}
    </div>
  );
}

export interface KeyValueRow {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  total?: boolean;
  unset?: boolean;
  ltr?: boolean;
}

export function KeyValue({ rows, label }: { rows: readonly KeyValueRow[]; label?: string }) {
  return (
    <dl className="lt-kv" aria-label={label}>
      {rows.map((r) => (
        <div key={r.label} data-slot="key-value-row" data-total={r.total || undefined} data-unset={r.unset || undefined}>
          <dt>{r.label}</dt>
          <dd>
            <bdi className={r.ltr ? 'lt-mono' : undefined} dir={r.ltr ? 'ltr' : undefined} data-ltr={r.ltr ? '' : undefined}>
              {r.value}
            </bdi>
            {r.note ? <span className="lt-kv-note">{r.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const STATUS_WORDS: Record<MoneyStatus, string> = {
  pending: 'Pending',
  failed: 'Failed',
  done: 'Done',
  unknown: 'Checking',
};

export function StatusChip({ status, label, returned = false }: { status: MoneyStatus; label?: string; returned?: boolean }) {
  return (
    <span className="lt-chip" data-status={status} data-returned={returned || undefined}>
      <span className="lt-chip-mark" aria-hidden="true" />
      {label ?? STATUS_WORDS[status]}
    </span>
  );
}

export interface TabLink {
  label: string;
  href: string;
  match?: readonly string[];
}

const pathOf = (href: string) => (href.split(/[?#]/)[0] ?? href).replace(/(.)\/$/, '$1');

export function currentTab(items: readonly TabLink[], pathname: string): string {
  const here = pathOf(pathname);
  const exact = items.find((t) => pathOf(t.href) === here);
  if (exact) return exact.href;
  let best = '';
  let found = '';
  for (const t of items) {
    const own = pathOf(t.href);
    const prefixes = [...(own.split('/').filter(Boolean).length > 1 ? [own] : []), ...(t.match ?? [])];
    for (const prefix of prefixes) {
      if ((here === prefix || here.startsWith(`${prefix}/`)) && prefix.length > best.length) {
        best = prefix;
        found = t.href;
      }
    }
  }
  return found;
}

const onRoute = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};
const routePath = () => (typeof location === 'undefined' ? '' : location.pathname);

const shown = new WeakMap<HTMLElement, string>();
function showLit(row: HTMLElement | null, lit: string) {
  if (!row || shown.get(row) === lit) return;
  shown.set(row, lit);
  reveal(row);
  if (typeof document !== 'undefined') void document.fonts?.ready.then(() => shown.get(row) === lit && reveal(row));
}
function reveal(row: HTMLElement) {
  const tab = row.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"], [aria-selected="true"]');
  if (!tab || row.scrollWidth <= row.clientWidth) return;
  const box = row.getBoundingClientRect();
  const at = tab.getBoundingClientRect();
  if (at.right > box.right) row.scrollLeft += at.right - box.right + 24;
  else if (at.left < box.left) row.scrollLeft -= box.left - at.left + 24;
}

export type TabsProps =
  | { items: readonly TabLink[]; current?: string; label: string }
  | {
      items: readonly { label: string; value: string }[];
      value: string;
      onChange: (value: string) => void;
      label?: string;
      id: string;
      className?: string;
      soft?: boolean;
    };

export function Tabs(props: TabsProps) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const path = React.useSyncExternalStore(onRoute, routePath, routePath);
  if (!('onChange' in props)) {
    const { items, current, label } = props;
    const lit = current ?? currentTab(items, path);
    return (
      <nav ref={(node) => showLit(node, lit)} className="lt-tabs" aria-label={label} data-region="section-tabs">
        {items.map((t) => (
          <a key={t.href} href={t.href} className="lt-tab" aria-current={t.href === lit ? 'page' : undefined}>
            {t.label}
          </a>
        ))}
      </nav>
    );
  }
  const { items, value, onChange, label, id, className, soft } = props;
  const at = Math.max(
    0,
    items.findIndex((t) => t.value === value),
  );
  const move = (event: React.KeyboardEvent<HTMLElement>, index: number) => {
    const next = nextTabIndex(index, readingArrow(event.key, isRightToLeft(event.currentTarget)), items.length);
    if (next === null) return;
    const item = items[next];
    if (!item) return;
    event.preventDefault();
    onChange(item.value);
    refs.current[next]?.focus();
  };
  return (
    <div className={['lt-tabs', soft ? 'lt-tabs-soft' : '', className ?? ''].filter(Boolean).join(' ')} role="tablist" aria-label={label}>
      {items.map((t, i) => (
        <button
          key={t.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`${id}-tab-${t.value}`}
          aria-controls={`${id}-panel-${t.value}`}
          aria-selected={i === at}
          tabIndex={i === at ? 0 : -1}
          className="lt-tab"
          onClick={() => onChange(t.value)}
          onKeyDown={(e) => move(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function nextTabIndex(index: number, key: string, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export function readingArrow(key: string, rtl: boolean): string {
  if (!rtl) return key;
  return key === 'ArrowLeft' ? 'ArrowRight' : key === 'ArrowRight' ? 'ArrowLeft' : key;
}

export function isRightToLeft(el: Pick<Element, 'closest'>): boolean {
  return el.closest('[dir]')?.getAttribute('dir')?.toLowerCase() === 'rtl';
}

const PANEL_CONTROL = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

export function panelIsTabStop(panel: Pick<ParentNode, 'querySelector'>): boolean {
  return panel.querySelector(PANEL_CONTROL) === null;
}

export function TabPanel({
  id,
  value,
  current,
  className,
  testId,
  children,
}: {
  id: string;
  value: string;
  current: string;
  className?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [stop, setStop] = React.useState(true);
  const shown = value === current;
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setStop(panelIsTabStop(el));
    read();
    const watch = new MutationObserver(read);
    watch.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['tabindex', 'href'] });
    return () => watch.disconnect();
  }, [shown]);
  if (!shown) return null;
  return (
    <div
      ref={ref}
      className={className ? `lt-tab-panel ${className}` : 'lt-tab-panel'}
      data-testid={testId}
      role="tabpanel"
      id={`${id}-panel-${value}`}
      aria-labelledby={`${id}-tab-${value}`}
      tabIndex={stop ? 0 : undefined}
    >
      {children}
    </div>
  );
}

export function SectionTabs<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div ref={(node) => showLit(node, value)} className="lt-tabs" role="group" aria-label={label} onKeyDown={moveFocusByArrow}>
      {items.map((t) => (
        <button key={t.value} type="button" className="lt-tab" aria-pressed={t.value === value} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function TabList<T extends string>({
  items,
  value,
  onChange,
  label,
  panelOf,
}: {
  items: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  panelOf?: (value: T) => string | undefined;
}) {
  const refs = React.useRef(new Map<T, HTMLButtonElement>());
  const go = (index: number) => {
    const next = items[(index + items.length) % items.length];
    if (!next) return;
    refs.current.get(next.value)?.focus();
    onChange(next.value);
  };
  const keys = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const rtl = event.currentTarget.closest('[dir="rtl"]') !== null;
    if (step !== undefined) go(index + (rtl && (event.key === 'ArrowRight' || event.key === 'ArrowLeft') ? -step : step));
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(items.length - 1);
    else return;
    event.preventDefault();
  };
  return (
    <div ref={(node) => showLit(node, value)} className="lt-tabs" role="tablist" aria-label={label}>
      {items.map((t, i) => (
        <button
          key={t.value}
          ref={(node) => {
            if (node) refs.current.set(t.value, node);
            else refs.current.delete(t.value);
          }}
          type="button"
          role="tab"
          className="lt-tab"
          aria-selected={t.value === value}
          aria-controls={panelOf?.(t.value)}
          tabIndex={t.value === value ? 0 : -1}
          onClick={() => t.value !== value && onChange(t.value)}
          onKeyDown={(event) => keys(event, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function RoomBar({ marks, children }: { marks?: DataMarks; children: React.ReactNode }) {
  return (
    <div className="lt-room-bar" data-region="room-bar" {...marks}>
      {children}
    </div>
  );
}

export interface DisclosureItem {
  value: string;
  title: React.ReactNode;
  body: React.ReactNode;
}

export function Disclosure({
  items,
  defaultOpen = [],
  multiple = false,
}: {
  items: readonly DisclosureItem[];
  defaultOpen?: readonly string[];
  multiple?: boolean;
}) {
  const [open, setOpen] = React.useState<readonly string[]>(defaultOpen);
  const base = React.useId();
  const toggle = (value: string) =>
    setOpen((now) => (now.includes(value) ? now.filter((v) => v !== value) : multiple ? [...now, value] : [value]));
  return (
    <div className="lt-disclosure">
      {items.map((item, i) => {
        const isOpen = open.includes(item.value);
        const head = `${base}-${i}-head`;
        const body = `${base}-${i}-body`;
        return (
          <div key={item.value} className="lt-disclosure-item" data-open={isOpen || undefined}>
            <h3 className="lt-disclosure-head">
              <button
                type="button"
                className="lt-disclosure-toggle"
                id={head}
                aria-expanded={isOpen}
                aria-controls={body}
                onClick={() => toggle(item.value)}
              >
                {item.title}
              </button>
            </h3>
            {isOpen ? (
              <div id={body} role="region" aria-labelledby={head} className="lt-disclosure-body">
                {item.body}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const dialogOpeners = new WeakMap<HTMLDialogElement, HTMLElement | null>();

export function Dialog({
  title,
  onClose,
  closeLabel,
  alert = false,
  pressOutside = false,
  returnTo,
  moveHint,
  children,
  'data-testid': testId,
}: {
  title: React.ReactNode;
  onClose: () => void;
  closeLabel: string;
  moveHint?: string;
  returnTo?: () => HTMLElement | null;
  alert?: boolean;
  pressOutside?: boolean;
  children: React.ReactNode;
  'data-testid'?: string;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) {
      const now = document.activeElement;
      dialogOpeners.set(d, now instanceof HTMLElement && now !== document.body ? now : null);
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
      const first = d.querySelector<HTMLElement>('[data-autofocus]');
      first?.focus();
      if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) first.select();
    }
    return () => {
      const stillShown = d.isConnected;
      if (stillShown) return;
      const target = returnTo?.() ?? dialogOpeners.get(d) ?? null;
      if (target?.isConnected) target.focus();
    };
  }, [returnTo]);
  return (
    <dialog
      ref={ref}
      className="lt-dialog"
      role={alert ? 'alertdialog' : undefined}
      aria-modal={alert ? true : undefined}
      data-testid={testId}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        if (!pressOutside || event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) onClose();
      }}
    >
      <header className="lt-sheet-head">
        {moveHint ? (
          <MoveHandle dialog={ref} hint={moveHint}>
            <h2 id={titleId} className="lt-sheet-title">
              {title}
            </h2>
          </MoveHandle>
        ) : (
          <h2 id={titleId} className="lt-sheet-title">
            {title}
          </h2>
        )}
        <button type="button" className="lt-button lt-button-secondary" aria-label={closeLabel} onClick={onClose}>
          ×
        </button>
      </header>
      <div className="lt-sheet-body">{children}</div>
    </dialog>
  );
}

const DIALOG_STEP = 16;

function keptInView(
  { at, by }: { at: { x: number; y: number }; by: { x: number; y: number } },
  box: { left: number; top: number; right: number; bottom: number },
  room: { width: number; height: number },
) {
  const along = (move: number, [start, end, size]: readonly [number, number, number]) => {
    const least = -start;
    return Math.min(Math.max(move, least), Math.max(size - end, least));
  };
  return { x: at.x + along(by.x, [box.left, box.right, room.width]), y: at.y + along(by.y, [box.top, box.bottom, room.height]) };
}

function MoveHandle({
  dialog,
  hint,
  children,
}: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  hint: string;
  children: React.ReactNode;
}) {
  const hintId = React.useId();
  const at = React.useRef({ x: 0, y: 0 });
  const drag = React.useRef<{ id: number; x: number; y: number } | null>(null);
  const move = (dx: number, dy: number) => {
    const d = dialog.current;
    if (!d) return;
    at.current = keptInView({ at: at.current, by: { x: dx, y: dy } }, d.getBoundingClientRect(), {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    d.style.transform = `translate(${at.current.x}px, ${at.current.y}px)`;
  };
  const STEPS: Record<string, [number, number]> = {
    ArrowLeft: [-DIALOG_STEP, 0],
    ArrowRight: [DIALOG_STEP, 0],
    ArrowUp: [0, -DIALOG_STEP],
    ArrowDown: [0, DIALOG_STEP],
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-roledescription="draggable"
      aria-describedby={hintId}
      className="lt-dialog-move"
      onKeyDown={(event) => {
        const step = STEPS[event.key];
        if (!step) return;
        event.preventDefault();
        move(step[0], step[1]);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        if (!from || from.id !== event.pointerId) return;
        move(event.clientX - from.x, event.clientY - from.y);
        drag.current = { id: from.id, x: event.clientX, y: event.clientY };
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      {children}
      <span id={hintId} hidden>
        {hint}
      </span>
    </div>
  );
}

export function Sheet({
  open,
  title,
  description,
  onClose,
  role = 'dialog',
  closeButton = role !== 'alertdialog',
  closeLabel,
  closeLang,
  titleLang,
  footer,
  testId,
  children,
}: {
  open: boolean;
  title: string;
  titleLang?: string;
  description?: React.ReactNode;
  onClose: () => void;
  role?: 'dialog' | 'alertdialog';
  closeButton?: boolean;
  closeLabel?: string;
  closeLang?: string;
  footer?: React.ReactNode;
  testId?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const descriptionId = React.useId();
  const titleId = React.useId();
  const alert = role === 'alertdialog';
  const opener = React.useRef<HTMLElement | null>(null);
  const giveBack = () => {
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected) back.focus();
  };
  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal?.();
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && d.open) {
      d.close();
      giveBack();
    }
  }, [open]);
  React.useEffect(() => giveBack, []);
  return (
    <dialog
      ref={ref}
      className="lt-sheet"
      data-testid={testId}
      role={alert ? 'alertdialog' : undefined}
      aria-modal={alert || undefined}
      aria-label={titleLang ? undefined : title}
      aria-labelledby={titleLang ? titleId : undefined}
      aria-describedby={description ? descriptionId : undefined}
      onClose={alert ? undefined : (e) => e.target === e.currentTarget && onClose()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      <header className="lt-sheet-head">
        <h2 className="lt-sheet-title" id={titleLang ? titleId : undefined} lang={titleLang}>
          {title}
        </h2>
        {closeButton ? (
          <button type="button" className="lt-button lt-button-secondary" aria-label={closeLabel} lang={closeLang} onClick={onClose}>
            Close
          </button>
        ) : null}
      </header>
      <div className="lt-sheet-body">
        {description ? (
          <p id={descriptionId} className="lt-description">
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {footer ? <footer className="lt-sheet-foot">{footer}</footer> : null}
    </dialog>
  );
}

export interface ListSelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
  title?: string;
  why?: string;
  data?: Readonly<Record<`data-${string}`, string>>;
}

export function ListSelect({
  label,
  labelledBy,
  describedBy,
  title,
  size = 'md',
  className,
  options,
  groupNotes,
  value,
  onChange,
  disabled,
  placeholder,
}: {
  label?: string;
  groupNotes?: Readonly<Record<string, string | undefined>>;
  labelledBy?: string;
  describedBy?: string;
  title?: string;
  size?: 'sm' | 'md';
  className?: string;
  options: readonly ListSelectOption[];
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const selected = options.findIndex((o) => o.value === value);
  const shown = options[selected]?.label ?? (value === '' && placeholder ? placeholder : value);
  const show = () => {
    setActive(Math.max(0, selected));
    setOpen(true);
  };
  const pick = (index: number) => {
    const option = options[index];
    if (option?.disabled) return;
    setOpen(false);
    if (option && option.value !== value) onChange?.(option.value);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = selectKey(event.key, open);
    if (step === null) return;
    if (event.key !== 'Tab') event.preventDefault();
    if (step === 'open') show();
    else if (step === 'close') setOpen(false);
    else if (step === 'pick') pick(active);
    else setActive((i) => nextOptionIndex(i, step, options.length));
  };
  const noteId = (group: string) => `${id}-${[...new Set(options.map((o) => o.group))].indexOf(group)}-note`;
  const row = (o: ListSelectOption, i: number) => (
    <li
      {...o.data}
      key={o.value}
      id={`${id}-${i}`}
      role="option"
      aria-selected={o.value === value}
      aria-disabled={o.disabled || undefined}
      aria-describedby={o.group !== undefined && groupNotes?.[o.group] ? noteId(o.group) : undefined}
      aria-description={o.why}
      title={o.title}
      data-active={i === active || undefined}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setActive(i)}
      onClick={() => pick(i)}
    >
      {o.label}
    </li>
  );
  const groupOf = (group: string) => (
    <li key={group} role="group" aria-label={group} className="lt-select-group">
      <span className="lt-select-group-name" aria-hidden="true">
        {group}
      </span>
      {groupNotes?.[group] ? (
        <span className="lt-select-group-note" id={noteId(group)}>
          {groupNotes[group]}
        </span>
      ) : null}
      <ul role="none">{options.map((o, i) => (o.group === group ? row(o, i) : null))}</ul>
    </li>
  );
  const first = (o: ListSelectOption, i: number) => options.findIndex((one) => one.group === o.group) === i;
  return (
    <div className={className ? `lt-select ${className}` : 'lt-select'}>
      <button
        type="button"
        role="combobox"
        className="lt-select-button"
        data-size={size === 'sm' ? 'sm' : undefined}
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && options.length > 0 ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      >
        <span>{shown}</span>
        <span className="lt-select-mark" aria-hidden="true" />
      </button>
      {open ? (
        <ul
          className="lt-select-list"
          role="listbox"
          id={`${id}-list`}
          aria-label={labelledBy ? undefined : label}
          aria-labelledby={labelledBy}
        >
          {options.map((o, i) => (o.group === undefined ? row(o, i) : first(o, i) ? groupOf(o.group) : null))}
          {options[active]?.why ? (
            <li role="presentation" className="lt-select-why">
              {options[active].why}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

type SelectStep = 'open' | 'close' | 'pick' | 'next' | 'previous' | 'first' | 'last';

export function selectKey(key: string, open: boolean): SelectStep | null {
  if (!open) return key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ' ? 'open' : null;
  if (key === 'Escape' || key === 'Tab') return 'close';
  if (key === 'Enter' || key === ' ') return 'pick';
  if (key === 'ArrowDown') return 'next';
  if (key === 'ArrowUp') return 'previous';
  if (key === 'Home') return 'first';
  if (key === 'End') return 'last';
  return null;
}

export function nextOptionIndex(index: number, step: 'next' | 'previous' | 'first' | 'last', count: number): number {
  if (count === 0) return 0;
  if (step === 'first') return 0;
  if (step === 'last') return count - 1;
  return Math.min(count - 1, Math.max(0, index + (step === 'next' ? 1 : -1)));
}

export function DecimalInput({
  label,
  hint,
  error,
  unit,
  steppers,
  stepLabels = { up: 'Increase', down: 'Decrease' },
  onMax,
  maxLabel = 'Max',
  onBbo,
  bboLabel = 'BBO',
  refusalWords = decimalRefusalWords,
  figure,
  ...given
}: DecimalBoxProps & {
  label?: string;
  figure?: boolean;
  hint?: React.ReactNode;
  error?: string;
  unit?: string;
  steppers?: boolean;
  stepLabels?: { up: string; down: string };
  onMax?: () => void;
  maxLabel?: string;
  onBbo?: () => void;
  bboLabel?: string;
  refusalWords?: (refused: DecimalRefusal, precision: number) => string;
}) {
  const auto = React.useId();
  const props = figure ? { ...given, readOnly: true, tabIndex: -1 } : given;
  const { draft, setDraft, refusesKey } = useDecimalDraft(props.value);
  const refusal = draft?.refused ? refusalWords(draft.refused, props.precision) : undefined;
  if (label === undefined) {
    const refusalId = `${props.id ?? auto}-refusal`;
    return (
      <>
        <DecimalBox
          {...props}
          draft={draft}
          setDraft={setDraft}
          refusesKey={refusesKey}
          aria-invalid={refusal ? true : props['aria-invalid']}
          aria-describedby={[props['aria-describedby'], refusal ? refusalId : null].filter(Boolean).join(' ') || undefined}
          title={refusal ?? props.title}
        />
        {refusal ? (
          <span id={refusalId} className="lt-sr" role="alert">
            {refusal}
          </span>
        ) : null}
      </>
    );
  }
  const id = props.id ?? auto;
  const shownError = error ?? refusal;
  const describedBy =
    [props['aria-describedby'], hint ? `${id}-hint` : null, shownError ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
  const { tick, value, onValueChange, precision, min, max, disabled, readOnly } = props;
  const showSteppers = (steppers ?? true) && tick !== undefined && !readOnly;
  const step = (direction: 1 | -1) => {
    if (tick === undefined || disabled || readOnly) return;
    const next = stepDecimal(value, tick, direction, { precision, min: min ?? '0', max });
    if (next !== value) onValueChange(next);
  };
  return (
    <div className="lt-field" data-unit={unit ? '' : undefined} data-figure={figure ? '' : undefined}>
      <label htmlFor={id}>{label}</label>
      <div className="lt-field-row lt-field-row-decimal">
        <DecimalBox
          {...props}
          draft={draft}
          setDraft={setDraft}
          refusesKey={refusesKey}
          id={id}
          dir="ltr"
          aria-invalid={shownError ? true : props['aria-invalid']}
          aria-describedby={describedBy}
        />
        {unit ? <span className="lt-field-unit">{unit}</span> : null}
        {showSteppers ? (
          <span className="lt-field-steps">
            <button type="button" tabIndex={-1} aria-label={stepLabels.up} disabled={disabled} onClick={() => step(1)}>
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <button type="button" tabIndex={-1} aria-label={stepLabels.down} disabled={disabled} onClick={() => step(-1)}>
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        ) : null}
        {onBbo ? (
          <button type="button" className="lt-field-key" disabled={disabled} onClick={onBbo}>
            {bboLabel}
          </button>
        ) : null}
        {onMax ? (
          <button type="button" className="lt-field-key" disabled={disabled} onClick={onMax}>
            {maxLabel}
          </button>
        ) : null}
      </div>
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
      {shownError ? (
        <small id={`${id}-error`} role="alert">
          {shownError}
        </small>
      ) : null}
    </div>
  );
}

type DecimalBoxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode' | 'min' | 'max'> & {
  value: string;
  onValueChange: (value: string) => void;
  precision: number;
  tick?: string;
  min?: string;
  max?: string;
};

function DecimalBox({
  value,
  onValueChange,
  precision,
  tick,
  min,
  max,
  onBlur,
  onKeyDown,
  draft,
  setDraft,
  refusesKey,
  ...rest
}: DecimalBoxProps & {
  draft: DecimalDraft | null;
  setDraft: (draft: DecimalDraft | null) => void;
  refusesKey: ReturnType<typeof useDecimalDraft>['refusesKey'];
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  const caret = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at !== null && ref.current && ref.current === document.activeElement) placeCaret(ref.current, at);
  });
  return (
    <input
      {...rest}
      data-slot="input"
      ref={ref}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (tick === undefined || rest.readOnly || rest.disabled || e.defaultPrevented) return;
        const next = stepValueForKey(value, tick, e.key, e.shiftKey, { precision, min: min ?? '0', max });
        if (next === null) return;
        e.preventDefault();
        if (next !== value) onValueChange(next);
      }}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={draft?.text ?? value}
      onChange={(e) => {
        const box = e.currentTarget;
        const raw = box.value;
        const read = readTypedDecimal(raw, { precision });
        const shown = draft?.text ?? value;
        if (refusesKey({ read, raw, shown, caret: box.selectionStart ?? raw.length })) {
          keepCaretAfterRefusedKey(box, raw, shown);
          return;
        }
        const kept = draftAfterTyping(raw, read, { precision });
        setDraft(kept);
        if ('refused' in read) {
          if (value !== '') onValueChange('');
          return;
        }
        const next = read.value;
        const at = Math.max(0, (box.selectionStart ?? raw.length) - (raw.length - (kept?.text ?? next).length));
        if (next !== value) {
          caret.current = at;
          onValueChange(next);
          return;
        }
        queueMicrotask(() => {
          if (box.isConnected && box.value === value) placeCaret(box, at);
        });
      }}
      onPaste={(e) => {
        if (rest.readOnly || rest.disabled) return;
        e.preventDefault();
        setDraft(null);
        const next = pastedDecimalValue(value, e.clipboardData.getData('text'), { precision });
        if (next !== value) onValueChange(next);
      }}
      onBlur={(e) => {
        const cleaned = blurDecimalValue(value);
        if (cleaned !== value) onValueChange(cleaned);
        onBlur?.(e);
      }}
    />
  );
}

function placeCaret(box: HTMLInputElement, at: number) {
  const pos = Math.min(at, box.value.length);
  box.setSelectionRange(pos, pos);
}

export function TestTag() {
  return <span className="lt-test">TEST</span>;
}

const FRESHNESS_WORDS: Record<Freshness, string> = { live: 'Live', stale: 'Stale', unknown: 'Unknown', refused: 'Refused' };

export function FreshnessChip({
  asOf,
  staleAfterMs,
  refused = false,
  showAsOf = false,
  now,
  reason,
  kind: fixed,
  labels,
  asOfLabel,
  timeZone,
}: {
  asOf: AsOf;
  staleAfterMs: number;
  refused?: boolean;
  showAsOf?: boolean;
  now?: number;
  reason?: string;
  kind?: Freshness;
  labels?: Partial<Record<Freshness, string>>;
  asOfLabel?: string;
  timeZone?: string;
}) {
  const clock = useFreshnessClock({ asOf, now, staleAfterMs, refused, enabled: fixed == null });
  const kind = fixed ?? freshnessOf({ asOf, now: clock, staleAfterMs, refused });
  const iso = showAsOf ? asOfIso(asOf) : null;
  const shown = iso ? formatAsOf(asOf, { now: clock, timeZone }) : null;
  return (
    <span className="lt-chip" role="status" data-freshness={kind} title={reason}>
      <span className="lt-chip-mark" aria-hidden="true" />
      <span>
        <span data-part="word">{labels?.[kind] ?? FRESHNESS_WORDS[kind]}</span>
        {iso && shown ? (
          <span className="lt-chip-when">
            {asOfLabel === undefined ? ' · as of ' : ` · ${asOfLabel} `}
            <time dateTime={iso}>{shown}</time>
          </span>
        ) : null}
      </span>
      {reason ? <span className="lt-sr">{reason}</span> : null}
    </span>
  );
}

export function Meter({ label, value, max = 100, text }: { label: string; value: number; max?: number; text: string }) {
  const shown = Math.max(0, Math.min(value, max));
  const share = max > 0 ? (shown / max) * 100 : 0;
  return (
    <div
      className="lt-meter"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={text}
      data-full={value >= max || undefined}
    >
      <span className="lt-meter-fill" style={{ inlineSize: `${share}%` }} />
      <span className="lt-sr">{text}</span>
    </div>
  );
}

export function BrandSample({
  label,
  accent,
  onAccent,
  children,
}: {
  label: string;
  accent: string;
  onAccent: string;
  children: React.ReactNode;
}) {
  const colour = /^#[0-9a-fA-F]{6}$/;
  const brand: React.CSSProperties & { '--lt-brand'?: string; '--lt-on-brand'?: string } = {
    '--lt-brand': colour.test(accent) ? accent : undefined,
    '--lt-on-brand': colour.test(onAccent) ? onAccent : undefined,
  };
  return (
    <figure className="lt-brand" aria-label={label} style={brand}>
      {children}
    </figure>
  );
}
