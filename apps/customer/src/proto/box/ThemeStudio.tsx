import './themes.css';
import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Key, SearchInput, Switch, TextAreaField, TextField, type IconName } from '@intafaced/ui/app';
import { useEventListener, useMediaQuery, useTimeout } from '../../shared/outside';
import { K, OwnSign } from './signs';
import { WaitLight } from './WaitLight';
import {
  addTheme,
  DARK_QUERY,
  duplicate,
  editTheme,
  hexFrom,
  hslFrom,
  HUE_SPANS,
  HUES,
  hueWithin,
  installed,
  isChanged,
  isHex,
  isUnsaved,
  jsonOf,
  linkOf,
  NAME_MAX,
  parseTheme,
  removeTheme,
  revertTheme,
  saveTheme,
  setLook,
  shownThemes,
  styleOf,
  themeInUse,
  useLook,
  type Hsl,
  type Installed,
  type Look,
  type Scheme,
  type Slot,
  type Span,
  type Theme,
} from './theme';
import { closeStudio, glideTo, useStudio } from './studio';

const NAMES: Record<Slot, string> = {
  background: 'Background',
  backgroundSecondary: 'End colour',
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

const reveal = (el: HTMLElement | null) => {
  if (el) glideTo(el);
};

const FIELD_ABOVE = 42;
const revealBelowField = (el: HTMLElement | null) => {
  if (el) glideTo(el, FIELD_ABOVE);
};
const focusSelf = (el: HTMLInputElement | null) => el?.focus({ preventScroll: true });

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
  const [typed, setTyped] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const now = options.findIndex(([v]) => v === value);
  const shown = options.filter(([, name]) => name.toLowerCase().includes(typed.trim().toLowerCase()));
  const open = () => {
    setTyped('');
    setAt(now);
  };
  const close = () => {
    root.current?.querySelector('button')?.focus();
    setAt(null);
  };
  useEventListener<PointerEvent>(at === null ? null : document, 'pointerdown', (e) => {
    if (!root.current?.contains(e.target as Node)) setAt(null);
  });
  const take = (i: number) => {
    const picked = shown[i];
    if (!picked) return;
    choose(picked[0]);
    close();
  };
  return (
    <div
      ref={root}
      className="bxt-choices"
      onKeyDown={(e) => {
        if (at === null) {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          open();
        } else if (e.key === 'Escape' || e.key === 'Tab') close();
        else if (e.key === 'ArrowDown') setAt(Math.max(0, Math.min(shown.length - 1, at + 1)));
        else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1));
        else if (e.key === 'Enter') take(at);
        else return;
        if (e.key === 'Tab') return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Key
        variant="quiet"
        data-bx="field"
        aria-label={label}
        aria-description={options[now]?.[1]}
        aria-haspopup="listbox"
        aria-expanded={at !== null}
        onClick={() => (at === null ? open() : close())}
      >
        <span className="bx-cut">{options[now]?.[1]}</span>
        <span className="bxt-arrow">
          <svg viewBox="0 0 8.5 14" aria-hidden="true">
            <path d="M1.25 4.5 4.25 1.5l3 3M1.25 9.5l3 3 3-3" />
          </svg>
        </span>
      </Key>
      {at === null ? null : (
        <div ref={revealBelowField} className="bxt-list">
          <SearchInput
            ref={focusSelf}
            role="combobox"
            aria-label={`Search ${label.toLowerCase()}`}
            aria-expanded="true"
            aria-controls={`bxt-${label}`}
            aria-activedescendant={shown[at] ? `bxt-${label}-${at}` : undefined}
            placeholder="Search…"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setAt(0);
            }}
          />
          <div className="bxt-options" role="listbox" id={`bxt-${label}`} aria-label={label}>
            {shown.map(([v, name], i) => (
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
            {shown.length === 0 ? <p className="bx-q">Nothing here for “{typed}”.</p> : null}
          </div>
        </div>
      )}
    </div>
  );
}

const shakeOf = (times: number) => (times === 0 ? undefined : times % 2 ? 'odd' : 'even');
const swatch = (color: string) => ({ '--bxt-color': color }) as CSSProperties;

function Preview({ theme, scheme }: { theme: Theme; scheme: Scheme }) {
  const row = (icon: IconName, hue: Slot, name: string, state: 'on' | 'near', right: ReactNode) => (
    <div className="bx-row" data-on={state === 'on' || undefined} data-near={state === 'near' || undefined}>
      <span className="bx-ic bxt-hue" data-hue={hue}>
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
        <WaitLight on />
        {row('chart', 'blue', 'The selected row', 'on', <span className="is-gain">▲ Price up</span>)}
        {row('star', 'yellow', 'The row under the pointer', 'near', <span className="is-down">▼ Price down</span>)}
        <div className="bxt-tags">
          {HUES.map((h) => (
            <span key={h} className="bxt-tag bxt-hue" data-hue={h}>
              {NAMES[h]}
            </span>
          ))}
        </div>
        <div className="bxt-pair">
          <span className="bx-field">A form field</span>
          <code className="bxt-code">
            <span data-token="word">open</span>(<span data-token="text">“theme”</span>) <span data-token="aside">// code</span>
          </code>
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

const HALF = 50;
function ColorPanel({ name, value, span, set }: { name: string; value: string; span?: Span; set: (hex: string) => void }) {
  const [own, setOwn] = useState<Hsl>(() => hslFrom(value));
  const [kept, setKept] = useState(() => span !== undefined && Math.abs(hueWithin(own.h, span) - own.h) % 360 < 1);
  const now = hexFrom(own) === value ? own : hslFrom(value);
  const [from, to] = kept && span ? span : [0, 360];
  const hue = kept && span ? hueWithin(now.h, span) : now.h;
  const take = (next: Hsl) => {
    setOwn(next);
    set(hexFrom(next));
  };
  const turn = (h: number) =>
    take({ h, s: Math.round(now.s) === 0 ? HALF : now.s, l: [0, 100].includes(Math.round(now.l)) ? HALF : now.l });
  const tone = (next: Partial<Hsl>) => hexFrom({ ...now, h: hue, ...next });
  const slider = (
    label: string,
    unit: string,
    at: number,
    ends: Span,
    stops: readonly string[],
    move: (n: number) => void,
    extra?: ReactNode,
  ) => (
    <div className="bxt-slide" style={{ '--bxt-track': `linear-gradient(to right, ${stops.join(', ')})` } as CSSProperties}>
      <span>{label}</span>
      {extra}
      <span>
        {Math.round(at < 0 ? at + 360 : at)}
        {unit}
      </span>
      <TextField
        type="range"
        label={`${name}: ${label.toLowerCase()}`}
        hideLabel
        min={ends[0]}
        max={ends[1]}
        value={Math.round(at)}
        onChange={(e) => move(Number(e.target.value))}
      />
    </div>
  );
  const steps = Array.from({ length: 11 }, (_, i) => i / 10);
  return (
    <div ref={reveal} className="bxt-panel" role="group" aria-label={`Change ${name}`}>
      {slider(
        'Hue',
        '°',
        hue,
        [from, to],
        steps.map((n) => hexFrom({ h: from + (to - from) * n, s: 100, l: HALF })),
        turn,
        span ? (
          <Key
            variant="quiet"
            data-bx="x"
            aria-label={`Stay near ${name.toLowerCase()}`}
            aria-pressed={kept}
            onClick={() => {
              if (!kept) {
                const h = hueWithin(now.h, span);
                if (h !== now.h) take({ ...now, h });
              }
              setKept(!kept);
            }}
          >
            <Icon name={kept ? 'lock' : 'unlink'} small />
          </Key>
        ) : null,
      )}
      {slider('Saturation', '%', now.s, [0, 100], [tone({ s: 0 }), tone({ s: 100 })], (n) => take({ ...now, h: hue, s: n }))}
      {slider(
        'Lightness',
        '%',
        now.l,
        [0, 100],
        steps.map((n) => tone({ l: n * 100 })),
        (n) => take({ ...now, h: hue, l: n }),
      )}
    </div>
  );
}

function ColorCell({
  name,
  value,
  span,
  locked,
  open,
  toggle,
  set,
}: {
  name: string;
  value: string;
  span?: Span;
  locked: boolean;
  open: boolean;
  toggle: () => void;
  set: (hex: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const take = (text: string) => {
    const hex = text.startsWith('#') ? text : `#${text}`;
    setTyped(isHex(hex) ? null : text);
    if (isHex(hex)) set(hex.toLowerCase());
  };
  return (
    <div
      className="bxt-cell"
      data-open={open || undefined}
      onKeyDown={(e) => {
        if (!open || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        toggle();
        e.currentTarget.querySelector('button')?.focus();
      }}
    >
      <div className="bxt-color" style={swatch(value)}>
        {locked ? (
          <span className="bxt-swatch" />
        ) : (
          <Key variant="quiet" data-bx="swatch" aria-label={`Pick ${name}`} aria-expanded={open} onClick={toggle}>
            <span className="bxt-swatch" />
          </Key>
        )}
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
      {open ? <ColorPanel name={name} value={value} span={span} set={set} /> : null}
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
  const [open, setOpen] = useState<string | null>(null);
  const { background, backgroundSecondary } = theme.color;
  const [gradient, setGradient] = useState(background !== backgroundSecondary);
  const [end, setEnd] = useState<string | null>(null);
  const paint = (next: Partial<Theme['color']>) => editTheme(theme.id, { color: { ...theme.color, ...next } });
  const price = (side: 'up' | 'down', hex: string) => editTheme(theme.id, { semantic: { ...theme.semantic, [side]: hex } });
  const cell = (key: string, name: string, value: string, set: (hex: string) => void, span?: Span) => (
    <ColorCell
      key={key}
      name={name}
      value={value}
      span={span}
      locked={locked}
      open={open === key && !locked}
      toggle={() => setOpen(open === key ? null : key)}
      set={set}
    />
  );
  const slot = (of: Slot, name = NAMES[of]) => cell(of, name, theme.color[of], (hex) => paint({ [of]: hex }), HUE_SPANS[of]);
  const choice = (label: string, of: ReactNode) => (
    <>
      <span>{label}</span>
      {of}
    </>
  );
  return (
    <div className="bxt-editor">
      <Preview theme={theme} scheme={look.scheme} />
      <div className="bxt-scroll">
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
        {locked ? null : (
          <div className="bx-form bxt-settings">
            {choice(
              'Appearance',
              <Choices
                label="Appearance"
                value={theme.appearance}
                options={[
                  ['dark', 'Dark'],
                  ['light', 'Light'],
                ]}
                choose={(appearance) => editTheme(theme.id, { appearance })}
              />,
            )}
            {choice(
              'Background',
              <Choices
                label="Background type"
                value={gradient ? 'gradient' : 'solid'}
                options={[
                  ['solid', 'One colour'],
                  ['gradient', 'A gradient of two colours'],
                ]}
                choose={(type) => {
                  setOpen(null);
                  setGradient(type === 'gradient');
                  if (type === 'solid' && gradient) setEnd(backgroundSecondary);
                  paint({ backgroundSecondary: type === 'solid' ? background : gradient ? backgroundSecondary : (end ?? background) });
                }}
              />,
            )}
          </div>
        )}
        <div className="bx-grp">Colours</div>
        <div className="bxt-colors">
          {gradient
            ? [slot('background', 'Start colour'), slot('backgroundSecondary')]
            : cell('background', NAMES.background, background, (hex) => paint({ background: hex, backgroundSecondary: hex }))}
          {(['text', 'selection', 'loader', ...HUES] as const).map((of) => slot(of))}
        </div>
        <div className="bx-grp">Prices</div>
        <div className="bxt-colors">
          {(['up', 'down'] as const).map((side) =>
            cell(side, side === 'up' ? 'Price up' : 'Price down', theme.semantic[side], (hex) => price(side, hex)),
          )}
        </div>
      </div>
    </div>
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
  const themes = shownThemes(look);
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
    <Key
      variant="quiet"
      data-bx="do"
      data-danger={danger || undefined}
      onClick={() => {
        run();
        requestAnimationFrame(() => {
          if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('[data-on][data-go]')?.focus();
        });
      }}
    >
      {label}
    </Key>
  );
  const unsaved = theme ? isUnsaved(look, theme.id) : false;
  const used = theme ? look[theme.appearance] === theme.id : false;
  return (
    <div role="dialog" aria-modal="true" aria-label="Themes" className="bxt">
      <div className="bx bx-portal" data-open data-system="app" data-palette="titanium">
        <div className="bx-veil" onPointerDown={closeStudio} />
        <div ref={attach} className="bx-box" data-themes tabIndex={-1} onKeyDown={keys}>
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
                  isUnsaved(look, t.id) ? (
                    <span className="bx-q">Unsaved</span>
                  ) : t.id === inUse.id ? (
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
          <OwnSign />
          <div className="bx-foot">
            <div className="bx-cut">{theme ? theme.name : at === ADD ? 'Add a shared theme' : 'What you see'}</div>
            <div>
              {at === ADD ? button('Add this theme', add) : null}
              {theme && isChanged(look, theme.id) ? button('Revert changes', () => revertTheme(theme.id)) : null}
              {theme && unsaved
                ? button('Save', () => {
                    saveTheme(theme.id);
                    tell('Theme saved');
                  })
                : null}
              {theme && !used && !unsaved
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
