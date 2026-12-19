import './themes.css';
import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Key, SearchInput, Switch, TextAreaField, TextField, type IconName } from '@intafaced/ui/app';
import { useEventListener, useMediaQuery, useTimeout } from '../../shared/outside';
import { K } from './signs';
import {
  addTheme,
  DARK_QUERY,
  duplicate,
  editTheme,
  HUES,
  installed,
  isHex,
  jsonOf,
  linkOf,
  NAME_MAX,
  parseTheme,
  removeTheme,
  setLook,
  SLOTS,
  styleOf,
  themeInUse,
  useLook,
  type Installed,
  type Look,
  type Scheme,
  type Slot,
  type Theme,
} from './theme';
import { closeStudio, glideTo, useStudio } from './studio';

const NAMES: Record<Slot, string> = {
  background: 'Background',
  backgroundSecondary: 'Background 2',
  text: 'Text',
  selection: 'Selection',
  loader: 'Loading light',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  magenta: 'Magenta',
};
const LOCKED = 'This theme is built in. Duplicate it to change it.';
const REFUSED = 'This is not one of our themes. Paste a theme link or its JSON.';
const SETTINGS = 'settings';
const ADD = 'add';

function Choices<T extends string>({
  label,
  value,
  options,
  choose,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  choose: (v: T) => void;
}) {
  const [at, setAt] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = options.findIndex(([v]) => v === value);
  useEventListener<PointerEvent>(at === null ? null : document, 'pointerdown', (e) => {
    if (!root.current?.contains(e.target as Node)) setAt(null);
  });
  const take = (i: number) => {
    choose(options[i]![0]);
    setAt(null);
  };
  return (
    <div
      ref={root}
      className="bxt-choices"
      onKeyDown={(e) => {
        if (at === null) {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          setAt(now);
        } else if (e.key === 'Escape' || e.key === 'Tab') setAt(null);
        else if (e.key === 'ArrowDown') setAt(Math.min(options.length - 1, at + 1));
        else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1));
        else if (e.key === 'Enter' || e.key === ' ') take(at);
        else return;
        if (e.key === 'Tab') return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Key
        variant="quiet"
        data-bx="field"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={at !== null}
        aria-controls={at === null ? undefined : `bxt-${label}`}
        aria-activedescendant={at === null ? undefined : `bxt-${label}-${at}`}
        onClick={(e) => {
          e.currentTarget.focus();
          setAt(at === null ? now : null);
        }}
      >
        <span className="bx-cut">{options[now]?.[1]}</span>
        <Icon name="chevdown" small />
      </Key>
      {at === null ? null : (
        <div className="bxt-list" role="listbox" id={`bxt-${label}`} aria-label={label}>
          {options.map(([v, name], i) => (
            <div
              key={v}
              id={`bxt-${label}-${i}`}
              role="option"
              aria-selected={i === at}
              className="bx-row"
              onPointerMove={() => i !== at && setAt(i)}
              onClick={() => take(i)}
            >
              <span className="bx-nm">
                <b>{name}</b>
              </span>
              {v === value ? (
                <span className="bx-r bxt-tick">
                  <Icon name="check" small />
                </span>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const shakeOf = (times: number) => (times === 0 ? undefined : times % 2 ? 'odd' : 'even');
const swatch = (color: string) => ({ '--bxt-color': color }) as CSSProperties;

function Preview({ theme, scheme }: { theme: Theme; scheme: Scheme }) {
  const row = (icon: IconName, name: string, state: 'on' | 'near' | 'rest', right: ReactNode) => (
    <div className="bx-row" data-on={state === 'on' || undefined} data-near={state === 'near' || undefined}>
      <span className="bx-ic">
        <Icon name={icon} small />
      </span>
      <span className="bx-nm">
        <b>{name}</b>
        <span className="bx-q">Quiet text</span>
      </span>
      <span className="bx-r">{right}</span>
    </div>
  );
  return (
    <div
      className="bx bxt-preview"
      data-system="app"
      data-palette="titanium"
      data-appearance={theme.appearance}
      role="img"
      aria-label={`How ${theme.name} looks`}
      style={styleOf(theme, scheme) as CSSProperties}
    >
      <div className="bxt-plate" inert>
        <span className="bxt-loading" />
        {row('chart', 'The selected row', 'on', <span className="is-gain">▲ Price up</span>)}
        {row('star', 'The row under the pointer', 'near', <span className="is-down">▼ Price down</span>)}
        {row('bell', 'Any other row', 'rest', <K>K</K>)}
        <div className="bxt-tags">
          {HUES.map((h) => (
            <span key={h} className="bxt-tag" data-hue={h}>
              {NAMES[h]}
            </span>
          ))}
        </div>
        <div className="bxt-bar">
          <span>The bottom bar</span>
          <span>
            Open <K>↵</K>
          </span>
        </div>
      </div>
    </div>
  );
}

function ColorCell({ name, value, locked, set }: { name: string; value: string; locked: boolean; set: (hex: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const take = (text: string) => {
    const hex = text.startsWith('#') ? text : `#${text}`;
    setTyped(isHex(hex) ? null : text);
    if (isHex(hex)) set(hex.toLowerCase());
  };
  return (
    <div className="bxt-color">
      <span className="bxt-swatch" style={swatch(value)}>
        <TextField type="color" label={`Pick ${name}`} hideLabel value={value} disabled={locked} onChange={(e) => take(e.target.value)} />
      </span>
      <span className="bx-cut">{name}</span>
      <span className="bx-field" data-bad={typed !== null || undefined}>
        <SearchInput
          aria-label={name}
          aria-invalid={typed !== null || undefined}
          readOnly={locked}
          maxLength={7}
          value={typed ?? value}
          onChange={(e) => take(e.target.value)}
          onBlur={() => setTyped(null)}
        />
      </span>
    </div>
  );
}

function Settings({ look }: { look: Look }) {
  const of = (appearance: 'dark' | 'light') =>
    installed(look)
      .filter((t) => t.appearance === appearance)
      .map((t) => [t.id, t.name] as const);
  const systemDark = useMediaQuery(DARK_QUERY);
  return (
    <div className="bx-form bxt-settings">
      <span>Follow the system</span>
      <div className="bx-fact">
        <Switch
          label="Follow the system"
          checked={look.appearance === 'system'}
          onChange={(on) => setLook({ appearance: on ? 'system' : themeInUse(look, systemDark).appearance })}
        />
      </div>
      {look.appearance === 'system' ? null : (
        <>
          <span>Always use</span>
          <Choices
            label="Always use"
            value={look.appearance}
            options={[
              ['dark', 'The dark theme'],
              ['light', 'The light theme'],
            ]}
            choose={(appearance) => setLook({ appearance })}
          />
        </>
      )}
      <span>Dark theme</span>
      <Choices label="Dark theme" value={look.dark} options={of('dark')} choose={(dark) => setLook({ dark })} />
      <span>Light theme</span>
      <Choices label="Light theme" value={look.light} options={of('light')} choose={(light) => setLook({ light })} />
      <span>Prices</span>
      <Choices
        label="Prices"
        value={look.scheme}
        options={[
          ['green-up', 'Up and down as the theme sets them'],
          ['red-up', 'Up and down swapped'],
          ['colorblind', 'Colour-blind colours'],
        ]}
        choose={(scheme) => setLook({ scheme })}
      />
    </div>
  );
}

function Editor({ theme, look }: { theme: Installed; look: Look }) {
  const locked = Boolean(theme.builtIn);
  const [name, setName] = useState<string | null>(null);
  const [refused, setRefused] = useState(0);
  const color = (slot: Slot, hex: string) => editTheme(theme.id, { color: { ...theme.color, [slot]: hex } });
  const price = (side: 'up' | 'down', hex: string) => editTheme(theme.id, { semantic: { ...theme.semantic, [side]: hex } });
  return (
    <>
      <Preview theme={theme} scheme={look.scheme} />
      <div className="bxt-name">
        <span className="bx-field" data-shake={shakeOf(refused)}>
          <SearchInput
            aria-label="Name"
            readOnly={locked}
            maxLength={NAME_MAX}
            value={name ?? theme.name}
            onChange={(e) => {
              const next = e.target.value;
              setName(next.trim() ? null : '');
              if (next.trim()) editTheme(theme.id, { name: next });
            }}
            onBlur={() => {
              if (name === '') setRefused((n) => n + 1);
              setName(null);
            }}
          />
          {locked ? (
            <span className="bxt-tip" tabIndex={0} role="img" aria-label={LOCKED}>
              <Icon name="lock" small />
              <span className="bxt-card" aria-hidden="true">
                {LOCKED}
              </span>
            </span>
          ) : null}
        </span>
      </div>
      <div className="bx-grp">Colours</div>
      <div className="bxt-colors">
        {SLOTS.map((s) => (
          <ColorCell key={`${theme.id}:${s}`} name={NAMES[s]} value={theme.color[s]} locked={locked} set={(hex) => color(s, hex)} />
        ))}
      </div>
      <div className="bx-grp">Prices</div>
      <div className="bxt-colors">
        {(['up', 'down'] as const).map((side) => (
          <ColorCell
            key={`${theme.id}:${side}`}
            name={side === 'up' ? 'Price up' : 'Price down'}
            value={theme.semantic[side]}
            locked={locked}
            set={(hex) => price(side, hex)}
          />
        ))}
      </div>
    </>
  );
}

function Ask({ theme, no, yes }: { theme: Installed; no: () => void; yes: () => void }) {
  const focus = useCallback((el: HTMLDivElement | null) => el?.querySelector('button')?.focus(), []);
  return (
    <div className="bxt-veil">
      <div ref={focus} className="bxt-ask" role="alertdialog" aria-modal="true" aria-labelledby="bxt-ask" aria-describedby="bxt-why">
        <Icon name="layers" />
        <b id="bxt-ask">Delete “{theme.name}”?</b>
        <p id="bxt-why" className="bx-q">
          You can’t undo this. Copy its link first if you may want it back.
        </p>
        <div>
          <Key variant="quiet" data-bx="ask" onClick={no}>
            Keep it
          </Key>
          <Key variant="quiet" data-bx="ask" data-danger="true" onClick={yes}>
            Delete
          </Key>
        </div>
      </div>
    </div>
  );
}

const writeClipboard = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

function Studio({ start }: { start: string }) {
  const look = useLook();
  const themes = installed(look);
  const systemDark = useMediaQuery(DARK_QUERY);
  const inUse = themeInUse(look, systemDark);
  const [at, setAt] = useState(start ? ADD : inUse.id);
  const [text, setText] = useState(start);
  const [shaken, setShaken] = useState(0);
  const [asking, setAsking] = useState(false);
  const [told, setTold] = useState<{ n: number; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  const theme = themes.find((t) => t.id === at);
  const found = useMemo(() => parseTheme(text), [text]);
  useTimeout(() => setTold(null), told ? 1_500 : null, told?.n);
  const tell = (words: string) => setTold((was) => ({ n: (was?.n ?? 0) + 1, text: words }));
  const attach = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (el) {
      back.current = document.activeElement;
      el.querySelector<HTMLElement>('[data-on]')?.focus({ preventScroll: true });
    } else if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus({ preventScroll: true });
  }, []);
  const rows = [SETTINGS, ...themes.map((t) => t.id), ADD];
  const go = (id: string) => {
    setAt(id);
    setShaken(0);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-go="${id}"]`)?.focus());
  };
  const copy = async (words: string, done: string) => {
    if (await writeClipboard(words)) return tell(done);
    setText(words);
    setAt(ADD);
    tell('Copy it from here');
  };
  const add = () => {
    if (!found) return setShaken((n) => n + 1);
    setText('');
    go(addTheme(found).id);
    tell('Theme added');
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (asking) {
        setAsking(false);
        go(at);
      } else closeStudio();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const within = box.current?.querySelector('.bxt-ask') ?? e.currentTarget;
      const stops = [
        ...within.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), textarea'),
      ].filter((x) => x.getClientRects().length);
      const i = stops.indexOf(document.activeElement as HTMLElement);
      const next = stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      next?.focus({ preventScroll: true });
      if (next) glideTo(next);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (e.target as HTMLElement).dataset.go) {
      e.preventDefault();
      go(rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(at) + (e.key === 'ArrowDown' ? 1 : -1)))]!);
    }
  };
  const entry = (id: string, icon: IconName, name: string, right?: ReactNode) => (
    <Key
      key={id}
      variant="quiet"
      data-bx="row"
      data-go={id}
      data-on={at === id || undefined}
      tabIndex={at === id ? undefined : -1}
      aria-current={at === id || undefined}
      onClick={() => go(id)}
    >
      <span className="bx-ic">
        <Icon name={icon} small />
      </span>
      <span className="bx-nm">
        <b>{name}</b>
      </span>
      <span className="bx-r">{right}</span>
    </Key>
  );
  const button = (label: string, run: () => void, danger = false) => (
    <Key variant="quiet" data-bx="do" data-danger={danger || undefined} onClick={run}>
      {label}
    </Key>
  );
  const used = theme ? look[theme.appearance] === theme.id : false;
  return (
    <div role="dialog" aria-modal="true" aria-label="Themes" className="bxt">
      <div className="bx bx-portal" data-open data-system="app" data-palette="titanium">
        <div className="bx-veil" onPointerDown={closeStudio} />
        <div ref={attach} className="bx-box" data-themes onKeyDown={keys}>
          <div className="bx-in">
            <Icon name="layers" />
            <b className="bxt-title">Themes</b>
            <Key variant="quiet" data-bx="x" aria-label="Close" onClick={closeStudio}>
              <Icon name="close" small />
            </Key>
          </div>
          <div className="bxt-panes">
            <nav className="bxt-side" aria-label="Themes">
              {entry(SETTINGS, 'sliders', 'What you see')}
              <div className="bx-grp">Themes</div>
              {themes.map((t) =>
                entry(
                  t.id,
                  t.builtIn ? 'lock' : 'layers',
                  t.name,
                  t.id === inUse.id ? (
                    <span className="bxt-tick" role="img" aria-label="In use">
                      <Icon name="check" small />
                    </span>
                  ) : (
                    <span className="bxt-dot" style={swatch(t.color.background)} />
                  ),
                ),
              )}
              {entry(ADD, 'plus', 'Add a shared theme')}
            </nav>
            <div className="bxt-main">
              {at === SETTINGS ? <Settings look={look} /> : null}
              {theme ? <Editor key={theme.id} theme={theme} look={look} /> : null}
              {at === ADD ? (
                <div className="bxt-add">
                  <div className="bxt-area" data-shake={shakeOf(shaken)}>
                    <TextAreaField
                      label="A theme link or its JSON"
                      bad={shaken > 0}
                      hint={shaken > 0 ? <span role="alert">{REFUSED}</span> : undefined}
                      spellCheck={false}
                      value={text}
                      onChange={(e) => {
                        setText(e.target.value);
                        setShaken(0);
                      }}
                    />
                  </div>
                  {found ? (
                    <>
                      <div className="bx-grp">{found.name}</div>
                      <Preview theme={found} scheme={look.scheme} />
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className="bx-foot">
            <div className="bx-cut">{theme ? theme.name : at === ADD ? 'Add a shared theme' : 'What you see'}</div>
            <div>
              {at === ADD ? button('Add this theme', add) : null}
              {theme && !used
                ? button(`Use as the ${theme.appearance} theme`, () => {
                    setLook({ [theme.appearance]: theme.id });
                    tell('Theme chosen');
                  })
                : null}
              {theme ? button('Duplicate', () => go(duplicate(theme).id)) : null}
              {theme ? button('Copy link', () => void copy(linkOf(theme, location.origin), 'Link copied')) : null}
              {theme ? button('Copy JSON', () => void copy(jsonOf(theme), 'JSON copied')) : null}
              {theme && !theme.builtIn ? button('Delete', () => setAsking(true), true) : null}
            </div>
          </div>
          {asking && theme ? (
            <Ask
              theme={theme}
              no={() => {
                setAsking(false);
                go(theme.id);
              }}
              yes={() => {
                setAsking(false);
                go(theme.appearance);
                removeTheme(theme.id);
                tell('Theme deleted');
              }}
            />
          ) : null}
        </div>
        <div className="bxt-hud" role="status" data-shown={told !== null || undefined}>
          {told?.text}
        </div>
      </div>
    </div>
  );
}

export function ThemeStudio() {
  const { open, start } = useStudio();
  return open ? <Studio key={start} start={start} /> : null;
}
