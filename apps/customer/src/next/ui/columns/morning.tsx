/** One page for a whole morning: what each part of the sentence would do, to change or take out, and one press. `base/command/morning.ts` reads and sets it. */
import { useEffect, useReducer, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import {
  beginOf,
  lastOf,
  morningOf,
  partsOf,
  setMorning,
  carry,
  type Kept,
  type Morning,
  type MorningLine,
  type Ran,
  type Size,
} from '../../base/command/morning.ts';
import type { Seen } from '../../base/command/rows.ts';
import { dollars } from '../../base/dollars.ts';
import { cover, veil } from '../../base/veil.ts';
import './morning.css';

const EXAMPLE = 'ETH and SOL, risk 1% stop 2%, alert me if BTC breaks yesterday’s high, no trades before 9';

export interface MorningOpen {
  readonly seen: Seen;
  /** What came after "set up my morning". */
  readonly said: string;
}
export function MorningPage({
  seen,
  said,
  write,
  close,
}: MorningOpen & {
  /** Goes on to a trade of this size, which has its own review. */
  write: (size: Size) => void;
  close: () => void;
}): JSX.Element {
  const [at, setAt] = useState<Kept>(() => beginOf(seen, said)),
    [edit, setEdit] = useState<{ id: string; text: string } | null>(null),
    [more, setMore] = useState(''),
    [ran, setRan] = useState<ReadonlyMap<string, Ran>>(new Map()),
    [state, go] = useState<'open' | 'busy' | 'set'>('open'),
    [, draw] = useReducer((n: number) => n + 1, 0),
    hidden = useSyncExternalStore(veil.watch, veil.on),
    say = (words: string): string => (hidden ? cover(dollars(words)) : dollars(words)),
    pressed = useRef(false),
    kept = lastOf(seen),
    last = kept.read(),
    frozen = useRef<Morning | null>(null),
    m = frozen.current ?? morningOf(seen, at.parts, new Set(at.struck)),
    from = useRef(m.from);
  from.current = m.from;
  const key = `${at.parts.join('\n')}|${state}`;
  // Prices move many times a second; a page that is read and changed by hand follows them twice.
  useEffect(() => {
    if (frozen.current) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const stop = from.current.map((one) =>
      one.watch(() => {
        wait ??= setTimeout(() => {
          wait = undefined;
          draw();
        }, 500);
      }),
    );
    return () => {
      clearTimeout(wait);
      stop.forEach((end) => end());
    };
  }, [key]);
  const change = (next: Kept): void => {
      setEdit(null);
      setAt({ parts: next.parts.filter((p, i, all) => all.indexOf(p) === i), struck: next.struck });
    },
    instead = (i: number, text: string): void => change({ ...at, parts: at.parts.flatMap((p, n) => (n === i ? partsOf(text) : [p])) }),
    strike = (l: MorningLine): void =>
      /^(?:charts|watch):/.test(l.id)
        ? change({ ...at, struck: [...at.struck, l.id] })
        : change({ ...at, parts: at.parts.filter((_, n) => n !== l.part) }),
    add = (): void => {
      if (more.trim()) change({ ...at, parts: [...at.parts, ...partsOf(more)] });
      setMore('');
    };
  async function set(): Promise<void> {
    if (pressed.current || m.holds) return;
    pressed.current = true;
    frozen.current = m;
    go('busy');
    kept.keep(at);
    const { left } = await setMorning(m, (id, r) => setRan((all) => new Map(all).set(id, r)));
    go('set');
    // The page is gone then, and says nothing any more.
    if (left) seen.host.told?.('Your morning is set.', true);
  }
  const undo = async (id: string, r: Ran): Promise<void> => {
    if (!r.undo) return;
    const back = await carry(r.undo.do);
    setRan((all) => new Map(all).set(id, back));
  };
  const goes = m.lines.filter((l) => l.run && l.off === null),
    // Where one line can't be set, the button's own words would leave open which ones are.
    some = goes.length > 0 && m.lines.some((l) => l.skips);
  return (
    <div className="mornings">
      {!at.parts.length && (
        <div className="m-none">
          <p>Say what belongs to it: the coins you trade, your risk, alerts, and until when you stay out.</p>
          <button type="button" className="m-pick" onClick={() => change({ parts: partsOf(EXAMPLE), struck: [] })}>
            {EXAMPLE}
          </button>
          {last.parts.length > 0 && (
            <button type="button" className="m-pick" onClick={() => change(last)}>
              Same as last time: {last.parts.join(', ')}
            </button>
          )}
        </div>
      )}
      <ul>
        {m.lines.map((l) => {
          const r = ran.get(l.id),
            mine = l.part !== null && state === 'open';
          return (
            <li key={l.id} data-off={(l.off !== null && !r) || r?.good === false || undefined} data-done={r?.good || undefined}>
              <div className="m-line">
                <div>
                  <b>{say(l.title)}</b>
                  {l.note && <p>{say(l.note)}</p>}
                  {l.more && !r && (
                    <details>
                      <summary>What this does</summary>
                      <p>{say(l.more)}</p>
                    </details>
                  )}
                  {r ? <p role="status">{say(r.words)}</p> : l.off !== null && <p className="m-off">{say(l.off)}</p>}
                </div>
                {mine && edit?.id !== l.id && (
                  <span className="m-acts">
                    <button type="button" onClick={() => setEdit({ id: l.id, text: at.parts[l.part!]! })} aria-label={`Change: ${l.title}`}>
                      Change
                    </button>
                    <button type="button" onClick={() => strike(l)} aria-label={`Take out: ${l.title}`}>
                      ×
                    </button>
                  </span>
                )}
                {r?.good && r.undo && (
                  <span className="m-acts">
                    <button type="button" onClick={() => void undo(l.id, r)}>
                      Undo
                    </button>
                  </span>
                )}
              </div>
              {l.sizes && (
                <dl>
                  {l.sizes.map((x) => (
                    <div key={x.market}>
                      <dt>{x.name}</dt>
                      <dd>{say(x.says)}</dd>
                      {x.line && state === 'open' && (
                        <button type="button" onClick={() => write(x)} aria-label={`Trade ${x.name} at this size`}>
                          Trade
                        </button>
                      )}
                    </div>
                  ))}
                </dl>
              )}
              {mine && edit?.id === l.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    instead(l.part!, edit.text);
                  }}
                >
                  <input
                    autoFocus
                    aria-label="This part, in your words"
                    value={edit.text}
                    onChange={(e) => setEdit({ id: l.id, text: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') return;
                      e.preventDefault();
                      e.stopPropagation();
                      setEdit(null);
                    }}
                  />
                  <button type="submit">OK</button>
                </form>
              )}
              {mine && l.off !== null && l.next.length > 0 && (
                <div className="m-next">
                  {l.next.map((x) => (
                    <button type="button" key={x} onClick={() => instead(l.part!, x)}>
                      {x}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {state === 'open' && (
        <form
          className="m-more"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input aria-label="Add something" placeholder="Add: max loss 200 a day" value={more} onChange={(e) => setMore(e.target.value)} />
          <button type="submit" disabled={!more.trim()}>
            Add
          </button>
        </form>
      )}
      <div className="m-end">
        {state === 'set' ? (
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={m.holds !== null || state === 'busy' || edit !== null}
            onClick={() => void set()}
          >
            {state === 'busy' ? 'Setting it up…' : some ? (goes.length === 1 ? 'Set this one' : `Set these ${goes.length}`) : 'Set it up'}
          </button>
        )}
        <p>
          {state === 'set'
            ? 'No order was sent.'
            : at.parts.length && m.holds
              ? m.holds
              : some
                ? `${say(goes.map((l) => l.title.replace(/: .*/, '')).join(' · '))}. No order is sent.`
                : 'Nothing is set yet. No order is sent.'}
        </p>
      </div>
    </div>
  );
}
