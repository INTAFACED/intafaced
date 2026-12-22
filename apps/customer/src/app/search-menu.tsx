import { Icon, SearchInput, type IconName } from '@intafaced/ui/app';
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useWhenSet } from '../shared/outside';

export interface RowAction {
  key: string;
  label: string;
  icon: IconName;
  run: () => void;
  keys?: string;
  pressed?: boolean;
}

export function ActionMenu({
  menu,
  back,
  title,
  words,
  actions,
  facts,
}: {
  menu: RefObject<HTMLDetailsElement | null>;
  back: () => void;
  title: ReactNode;
  words: { name: string; keys: string; narrow: string; none: string };
  actions: readonly RowAction[];
  facts?: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const typed = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = actions.filter((action) => typed.every((word) => action.label.toLowerCase().includes(word)));
  const cursor = Math.min(at, shown.length - 1);
  useWhenSet(shown[cursor] ? `${id}-${cursor}` : null, (row) => document.getElementById(row)?.scrollIntoView?.({ block: 'nearest' }));
  const run = (action: RowAction | undefined) => {
    if (!action) return;
    if (menu.current) menu.current.open = false;
    action.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step && shown.length) setAt((cursor + step + shown.length) % shown.length);
    else if (event.key === 'Enter') {
      if (!event.repeat) run(shown[cursor]);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <details
      ref={menu}
      className="finder-pane"
      data-actions=""
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
        else {
          setText('');
          setAt(0);
        }
      }}
    >
      <summary aria-keyshortcuts="Meta+K Control+K Alt+Enter">
        {words.name} <kbd className="finder-kbd">{words.keys}</kbd>
      </summary>
      {open && (
        <div
          className="finder-away"
          aria-hidden="true"
          onPointerDown={(event) => {
            event.preventDefault();
            if (menu.current) menu.current.open = false;
            back();
          }}
        />
      )}
      <div className="finder-actions">
        <div className="finder-menu__title">{title}</div>
        <ul id={id} role="listbox" aria-label={words.name} className="finder-menu">
          {shown.map((action, position) => (
            <li
              key={action.key}
              id={`${id}-${position}`}
              role="option"
              aria-selected={open && position === cursor}
              className="finder-menu__row"
              onMouseMove={() => {
                if (position !== cursor) setAt(position);
              }}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => run(action)}
            >
              <Icon name={action.icon} small />
              <span>{action.label}</span>
              {action.keys ? <kbd className="finder-kbd">{action.keys}</kbd> : null}
            </li>
          ))}
        </ul>
        {shown.length ? null : (
          <p className="finder-note" role="status">
            {words.none}
          </p>
        )}
        {facts}
        <div className="finder-menu__field">
          <SearchInput
            role="combobox"
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={shown[cursor] ? `${id}-${cursor}` : undefined}
            aria-label={words.narrow}
            placeholder={words.narrow}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setAt(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
      </div>
    </details>
  );
}
