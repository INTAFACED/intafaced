import './messages.css';
import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Key } from '@intafaced/ui/app';
import { useEventListener, useMediaQuery } from '../../shared/outside';
import { ACTION_KEYS, actionName, type MessageAction, type Toast } from './messages';
import { K, MOD } from './signs';
import { cutOff, dropToast, messages, runMessageAction, setUi, useUi } from './ui';

const keySign = (a: MessageAction) => `${MOD}⇧${ACTION_KEYS[a.do].toUpperCase()}`;

function Sign({ t }: { t: Toast }) {
  return (
    <span className="bx-sign">
      {t.tone === 'work' ? (
        <svg className="bx-turning" data-bx="spin" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" />
          <path d="M7 1.5A5.5 5.5 0 0 1 12.5 7" />
        </svg>
      ) : (
        <span className={t.tone === 'error' ? 'bx-err' : 'bx-gain-ok'}>
          <Icon name={t.tone === 'error' ? 'close' : t.actions?.some((a) => a.do === 'keep-word') ? 'star' : 'check'} small />
        </span>
      )}
      <Key variant="quiet" data-bx="x" aria-label="Dismiss" onClick={() => dropToast(t.id)}>
        <Icon name="close" small />
      </Key>
    </span>
  );
}

function NoteMenu({ t }: { t: Toast }) {
  const { note, stack } = useUi();
  const keyed = stack.at(-1)!.v !== 'review';
  const attach = useCallback((el: HTMLDivElement | null) => el?.focus({ preventScroll: true }), []);
  useEventListener<PointerEvent>(
    document,
    'pointerdown',
    (e) => {
      if (!(e.target instanceof Element && e.target.closest('.bx-note, .bx-toast'))) messages.closeNote(false);
    },
    true,
  );
  if (note?.id !== t.id) return null;
  const items: { name: string; sign?: string; run: () => void }[] = (t.actions ?? []).map((a) => ({
    name: actionName(a),
    sign: keyed ? keySign(a) : undefined,
    run: () => runMessageAction(t.id, a),
  }));
  if (t.sticky) items.push({ name: 'Close this message', run: () => dropToast(t.id) });
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape' || e.key === 'Tab' || (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 't')) {
      e.preventDefault();
      if (!e.repeat) messages.closeNote();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!mod && !e.repeat) items[note.at]?.run();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const at = Math.max(0, Math.min(items.length - 1, note.at + (e.key === 'ArrowDown' ? 1 : -1)));
      setUi({ note: { ...note, at } });
    }
  };
  return (
    <div
      ref={attach}
      tabIndex={-1}
      role="menu"
      aria-label={t.title}
      aria-activedescendant={items.length ? `bx-n-${note.at}` : undefined}
      className="bx-note"
      onKeyDown={keys}
    >
      <p>
        <b>{t.title}</b>
        {t.sub ? <span className="bx-q">{t.sub}</span> : null}
      </p>
      {items.map((item, i) => (
        <Key
          key={item.name}
          id={`bx-n-${i}`}
          variant="quiet"
          role="menuitem"
          tabIndex={-1}
          data-bx="row"
          data-on={i === note.at || undefined}
          onMouseMove={() => i !== note.at && setUi({ note: { ...note, at: i } })}
          onClick={item.run}
        >
          <span className="bx-nm">
            <b>{item.name}</b>
          </span>
          <span className="bx-r">{item.sign ? <K>{item.sign}</K> : null}</span>
        </Key>
      ))}
    </div>
  );
}

function Message({ t, bar = false }: { t: Toast; bar?: boolean }) {
  const { note } = useUi();
  const open = note?.id === t.id;
  const { id } = t;
  const leave = useCallback((el: HTMLDivElement | null) => void (el ?? messages.letGo(id, 'pointer')), [id]);
  const [cut, setCut] = useState(false);
  const said = `${t.title}|${t.sub ?? ''}`;
  const measure = useCallback((el: HTMLElement | null) => void (el && said && setCut(cutOff())), [said]);
  const more = Boolean(t.actions?.length || t.sticky || cut);
  const toggle = () => (open ? messages.closeNote() : messages.openNote(id));
  const words = (
    <>
      <b>{t.title}</b>
      {t.sub ? <span className="bx-q">{t.sub}</span> : null}
    </>
  );
  const actions = t.actions ?? [];
  const [first] = actions;
  return (
    <div
      ref={leave}
      className="bx-toast"
      data-tone={t.tone}
      role={!bar && t.tone === 'error' ? 'alert' : undefined}
      onPointerEnter={() => messages.hold(id, 'pointer')}
      onPointerLeave={() => messages.letGo(id, 'pointer')}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
    >
      <Sign t={t} />
      {bar && more ? (
        <Key variant="quiet" tabIndex={-1} data-bx="note" data-words aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          {words}
        </Key>
      ) : (
        <span data-words ref={bar ? measure : undefined}>
          {words}
        </span>
      )}
      {bar ? (
        more ? (
          <K>{`${MOD}T`}</K>
        ) : null
      ) : actions.length > 1 ? (
        <Key variant="quiet" data-bx="more" aria-haspopup="menu" aria-expanded={open} aria-label="What you can do" onClick={toggle}>
          ⋯
        </Key>
      ) : first ? (
        <Key variant="quiet" data-bx="use" onClick={() => runMessageAction(id, first)}>
          {actionName(first)}
        </Key>
      ) : null}
      {open ? <NoteMenu t={t} /> : null}
    </div>
  );
}

const barHere = (el: HTMLElement | null) => setUi({ bar: el !== null });
export function BarLeft({ where }: { where: ReactNode }) {
  const { toasts } = useUi();
  const t = toasts.at(-1);
  const spoke = useRef(false);
  const back = !t && spoke.current;
  if (t) spoke.current = true;
  return (
    <div
      ref={barHere}
      className={t ? 'bx-told bx-toasts' : 'bx-cut bx-where'}
      data-bx={t ? undefined : 'where'}
      data-back={back || undefined}
    >
      {t ? <Message key={t.id} t={t} bar /> : where}
    </div>
  );
}

export function Spoken() {
  const { open, toasts } = useUi();
  const t = toasts.at(-1);
  return (
    <span className="bx-spoken" role="status" aria-live="polite">
      {open && t ? `${t.title}${t.sub ? `. ${t.sub}` : ''}` : ''}
    </span>
  );
}

export function Toasts() {
  const { toasts, open, bar } = useUi();
  const phone = useMediaQuery('(max-width: 767px)');
  const here = open && bar && !phone ? [] : toasts;
  return (
    <div
      className="bx bx-toasts"
      data-system="app"
      data-palette="titanium"
      role={open ? undefined : 'status'}
      aria-live={open ? undefined : 'polite'}
    >
      {here.map((t) => (
        <Message key={t.id} t={t} />
      ))}
    </div>
  );
}
