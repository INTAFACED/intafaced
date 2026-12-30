/**
 * The box in React. It gives a drawing everything to spread on its elements, so that keys, focus and the words for a screen reader are
 * right without thinking about them:
 *
 *   const box = useCommand(plug, { here: () => market, open: setMarket, places });
 *   {box.state.open && <div {...box.window}><input {...box.field} /><div {...box.list}>{rows}</div></div>}
 *
 * ⌘K, Ctrl K and, outside a text field, `/` open it. `box.open('long btc ')` opens it with a text from a button of your own.
 */
import { seen } from '../rest.ts';
import {
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefCallback,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import type { Plug } from '../../plug.ts';
import { Command, type State } from './command.ts';
import type { Field, Host, Row } from './rows.ts';

const writes = (el: Element | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** One box for each plug, so that a product may take its window away: the words typed a moment ago and what can be undone stay. */
const boxes = new WeakMap<Plug, Command>();
function boxOf(plug: Plug, host: Host): Command {
  let c = boxes.get(plug);
  if (!c) boxes.set(plug, (c = new Command(plug, host)));
  return c;
}

export type Box = ReturnType<typeof useCommand>;
export function useCommand(plug: Plug, host: Host) {
  // One box for each plug; `around` gives it the newest host at every draw.
  const command = boxOf(plug, host);
  command.around(host);
  const state: State = useSyncExternalStore(command.watch, command.read, command.read);
  const id = useId(),
    input = useRef<HTMLInputElement | null>(null),
    panel = useRef<HTMLElement | null>(null),
    from = useRef<Element | null>(null);
  const open = useCallback(
    (text = ''): void => {
      // What a mouse pressed last gets no ring back: only where the keyboard stood is returned to.
      if (!command.read().open) from.current = document.activeElement?.matches(':focus-visible') ? document.activeElement : null;
      // Drawn before this key press is over, so that the next letter already lands in the field.
      flushSync(() => command.open(text));
    },
    [command],
  );

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (command.read().open || e.repeat || e.isComposing || e.altKey || e.shiftKey) return;
      const mod = e.metaKey || e.ctrlKey;
      // ⌘. does the last thing again, from any screen.
      if (mod && e.key === '.' && command.mine.kept.last) {
        e.preventDefault();
        e.stopPropagation();
        open();
        command.repeat();
        return;
      }
      if (!(mod && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) && !(!mod && e.key === '/' && !writes(document.activeElement)))
        return;
      // A list with its own finder says / beside it, so there the key belongs to that field.
      if (!mod && [...document.querySelectorAll<HTMLElement>('[data-slash]')].some((el) => el.offsetParent && seen(el))) return;
      e.preventDefault();
      e.stopPropagation();
      open();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [command, open]);

  useEffect(() => () => command.close(), [command]);

  // ---- where the cursor stands
  const step = `${state.open}|${state.step}|${!!state.menu}|${state.ask?.at ?? ''}`;
  const stand = useEffectEvent(() => {
    if (!state.open) {
      const back = from.current;
      from.current = null;
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
      return;
    }
    // A native dialog takes focus when opened. Focusing inside it while closed forces an extra desk layout.
    if (panel.current?.closest('dialog:not([open])')) return;
    if (state.step === 'review') panel.current?.focus({ preventScroll: true });
    else
      (panel.current?.querySelector<HTMLElement>('[data-command-focus]') ?? (state.step === 'list' ? input.current : panel.current))?.focus(
        { preventScroll: true },
      );
  });
  // `step` is made of these: the cursor moves only when the step does.
  useLayoutEffect(() => stand(), [step]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!state.open || !state.select || !el) return;
    // Remember the range without asking the closed dialog to focus the input. Window restores it on open.
    if (el.closest('dialog:not([open])')) el.setSelectionRange(0, el.value.length);
    else el.select();
  }, [state.select, state.open]);
  // While speaking, scroll the field to the end so the words just spoken (e.g. the stop) stay in view.
  const spokenText = state.open && state.step === 'list' && command.isSpoken() ? state.text : '';
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || !spokenText) return;
    const end = el.value.length;
    if (document.activeElement === el) el.setSelectionRange(end, end);
    el.scrollLeft = el.scrollWidth;
  }, [spokenText]);
  // A review counts as seen once it has been painted.
  const reviewed = state.open && state.review?.state === 'ready' ? state.review.reviewed?.id : undefined;
  useEffect(() => {
    if (!reviewed) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => command.drawn(reviewed));
    });
    return () => cancelAnimationFrame(frame);
  }, [command, reviewed]);
  const chosen = useCallback<RefCallback<HTMLElement>>((el) => {
    if (!el) return;
    const show = (): void => el.scrollIntoView({ block: 'nearest' });
    const closed = el.closest('dialog:not([open])');
    if (!closed) return show();
    // Nothing scrolls in a closed dialog. The remembered row is shown once it opens, still before the first paint.
    const opening = new MutationObserver(() => {
      if (!closed.hasAttribute('open')) return;
      opening.disconnect();
      show();
    });
    opening.observe(closed, { attributes: true, attributeFilter: ['open'] });
    return () => opening.disconnect();
  }, []);

  const rowId = (i: number): string => `${id}row${i}`,
    actId = (i: number): string => `${id}act${i}`;
  const keep = (e: MouseEvent): void => e.preventDefault(); // a click never takes the cursor out of the field
  return {
    command,
    state,
    open,
    close: () => command.close(),
    /** On the outermost element of the box. */
    window: {
      ref: (el: HTMLElement | null) => {
        panel.current = el;
      },
      role: 'dialog' as const,
      'aria-modal': true,
      'aria-label': 'Search and do anything',
      tabIndex: -1,
      onKeyDown: (e: KeyboardEvent): void => {
        const el = e.target,
          field = el === input.current ? input.current : null;
        // The field may be a letter ahead of what was drawn. Enter belongs to the letters.
        // Only sync when the DOM value actually differs so unchanged spoken lines keep their competing alternatives.
        if (
          field &&
          command.read().step === 'list' &&
          !command.read().menu &&
          !e.nativeEvent.isComposing &&
          field.value !== command.read().text
        )
          command.type(field.value);
        // A marked text is copied as text.
        if (
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === 'c' &&
          (String(getSelection() ?? '') || (el instanceof HTMLInputElement && el.selectionStart !== el.selectionEnd))
        )
          return;
        // A focused button handles Enter and Space natively instead of running the highlighted list row.
        if (el instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) {
          e.stopPropagation();
          return;
        }
        // Tab from a focused button wraps cleanly inside the dialog instead of triggering field completion.
        if (!field && e.key === 'Tab' && panel.current) {
          wrap(e, panel.current);
          e.stopPropagation();
          return;
        }
        // A button that has the focus is pressed with the space bar.
        if (
          command.key(
            {
              key: e.key,
              code: e.code,
              metaKey: e.metaKey,
              ctrlKey: e.ctrlKey,
              altKey: e.altKey,
              shiftKey: e.shiftKey,
              repeat: e.repeat,
              isComposing: e.nativeEvent.isComposing,
              keyCode: e.keyCode,
            },
            !field || (field.selectionStart === field.value.length && field.selectionEnd === field.value.length),
          )
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === 'Tab' && panel.current) wrap(e, panel.current);
        // Nothing typed here reaches the keys of the page behind.
        e.stopPropagation();
      },
    },
    /** On the dark behind the box: a press there closes it. */
    veil: {
      'aria-hidden': true,
      onMouseDown: (e: MouseEvent): void => {
        e.preventDefault();
        command.close();
      },
    },
    /** On the one search field. */
    field: {
      ref: input,
      role: 'combobox' as const,
      'aria-label': 'Search, trade or do anything',
      'aria-expanded': true,
      'aria-autocomplete': 'list' as const,
      'aria-controls': `${id}list`,
      'aria-activedescendant': state.at >= 0 ? rowId(state.at) : undefined,
      autoComplete: 'off',
      autoCorrect: 'off',
      autoCapitalize: 'off',
      spellCheck: false,
      value: state.text,
      onChange: (e: ChangeEvent<HTMLInputElement>): void => command.type(e.target.value),
      onPaste: (e: ClipboardEvent<HTMLInputElement>): void => {
        const el = e.currentTarget,
          whole = !el.value.trim() || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
        if (command.paste(e.clipboardData.getData('text'), whole)) e.preventDefault();
      },
    },
    /** On the element that holds the rows. */
    list: { id: `${id}list`, role: 'listbox' as const, 'aria-label': 'Results' },
    /** On one row. `i` counts through all groups. */
    row: (r: Row, i: number) => ({
      id: rowId(i),
      role: 'option' as const,
      'aria-selected': i === state.at,
      'aria-disabled': !!(r.off || r.gone) || undefined,
      ref: i === state.at ? chosen : undefined,
      onMouseDown: keep,
      onClick: (): void => {
        command.choose(i);
        command.run(r);
      },
      onContextMenu: (e: MouseEvent): void => {
        e.preventDefault();
        command.menu(r);
      },
    }),
    /** On the little field above the actions. */
    menuField: {
      'data-command-focus': '',
      role: 'combobox' as const,
      'aria-label': 'Search the actions',
      'aria-expanded': true,
      'aria-controls': `${id}acts`,
      'aria-activedescendant': state.menu?.acts[state.menu.at] ? actId(state.menu.at) : undefined,
      autoComplete: 'off',
      spellCheck: false,
      value: state.menu?.text ?? '',
      onChange: (e: ChangeEvent<HTMLInputElement>): void => command.menuType(e.target.value),
    },
    menuList: { id: `${id}acts`, role: 'listbox' as const, 'aria-label': `Actions for ${state.menu?.row.title ?? ''}` },
    act: (i: number) => ({
      id: actId(i),
      role: 'option' as const,
      'aria-selected': i === state.menu?.at,
      'aria-disabled': !!state.menu?.acts[i]?.off || undefined,
      ref: i === state.menu?.at ? chosen : undefined,
      onMouseDown: keep,
      onClick: (): void => {
        const menu = state.menu,
          act = menu?.acts[i];
        if (menu && act) command.run(menu.row, act.id);
      },
    }),
    /** On the field of a question. */
    askField: (f: Field, i: number) => ({
      ...(i === state.ask?.at ? { 'data-command-focus': '' } : {}),
      id: `${id}ask${i}`,
      'aria-label': f.label,
      'aria-invalid': state.ask?.wrong?.field === f.id || undefined,
      autoComplete: 'off',
      spellCheck: false,
      placeholder: f.hint,
      value: state.ask?.values[f.id] ?? '',
      onFocus: (e: { currentTarget: HTMLInputElement }): void => {
        command.askAt(i);
        e.currentTarget.select();
      },
      onChange: (e: ChangeEvent<HTMLInputElement>): void => command.answer(f.id, e.target.value),
    }),
    /** On the button that sends. It sleeps for the first moment, and after its time is over. */
    confirm: { type: 'button' as const, 'aria-disabled': !state.review?.awake || undefined, onClick: (): void => command.confirm() },
  };
}
/** Tab stays inside the box. */
function wrap(e: KeyboardEvent, box: HTMLElement): void {
  const all = [...box.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), a[href]')],
    first = all[0],
    last = all.at(-1),
    now = document.activeElement;
  if (!first || !last) return e.preventDefault();
  if (e.shiftKey ? now === first || now === box : now === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
