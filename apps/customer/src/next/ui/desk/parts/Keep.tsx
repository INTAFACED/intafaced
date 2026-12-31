import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Draft, Position, Reviewed } from '../../../plug';
import { plainly } from '../../../base/command/numbers';
import { add, cmp, div, isDec, mul, round, sub, toStep } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { base, costs, makes, number, Pair, tone, units, useFeed, useNow, usePlug, val } from '../core';
import { Window } from '../look';
import './keep.css';
import { goodUntil } from '../../../base/good-until';
import { ENTER } from '../../../base/keys';

type Change = { row: Position; left: string; draft: Draft };
type Edits = Record<string, { row: Position; raw: string }>;
const same = (r: Position, now?: Position) =>
  now && r.size === now.size && r.openedAt === now.openedAt && r.entry === now.entry && r.side === now.side;
function amount(raw: string, r: Position, step: string) {
  const pct = raw.endsWith('%'),
    n = plainly(pct ? raw.slice(0, -1) : raw);
  if (!isDec(n) || cmp(n, '0') < 0) return null;
  if (pct && cmp(n, '100') <= 0) {
    // Round the reduction down, so we never sell more than requested.
    const close = toStep(mul(r.size, div(sub('100', n), '100', 'floor'), 'floor'), step, 'floor');
    return sub(r.size, close);
  }
  return !pct && cmp(n, r.size) <= 0 && cmp(n, toStep(n, step, 'floor')) === 0 ? n : null;
}
const ratio = (value: string, equity: string) =>
  cmp(equity, '0') > 0 ? number(round(div(value, equity, 'half-up'), 2, 'half-up')) + '×' : 'Unknown';

export function useKeep(active: boolean) {
  const p = usePlug(),
    ps = useFeed(p.positions),
    account = useFeed(p.account),
    markets = useFeed(p.markets);
  const [edits, save] = useState<Edits | null>(null),
    [review, show] = useState<Change[] | null>(null);
  const enabled = active && p.mode !== 'watching' && ps.is === 'known' && markets.is === 'known' && account.is === 'known';
  useEffect(() => {
    if (!edits || review) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open],:popover-open,[data-unit-menu]')) {
        e.preventDefault();
        save(null);
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [edits, review]);
  const changes: Change[] = [],
    bad = new Set<string>();
  let error = '',
    before = 'Unknown',
    after = 'Unknown';
  if (edits && enabled) {
    let gross = '0',
      remaining = '0';
    for (const r of ps.value) {
      gross = add(gross, r.value);
      const typed = edits[r.market],
        step = markets.value.find((m) => m.id === r.market)?.sizeStep;
      const left = typed && step ? amount(typed.raw, r, step) : r.size;
      if (typed && (!same(typed.row, r) || left === null || !step)) {
        bad.add(r.market);
        error ||= !same(typed.row, r)
          ? 'Position changed · Start again'
          : base(r.market) + ' · Keep 0–' + units(r.size) + ' in steps of ' + step + ' or use %';
      } else if (left != null && cmp(left, r.size) < 0) {
        const share = div(sub(r.size, left), r.size, 'ceil');
        changes.push({
          row: r,
          left,
          draft: { do: 'close', market: r.market, kind: 'market', share, ...(cmp(left, '0') === 0 ? { orders: 'cancel' as const } : {}) },
        });
      }
      remaining = add(remaining, mul(left ?? r.size, r.mark, 'half-up'));
    }
    if (Object.keys(edits).some((id) => !ps.value.some((r) => r.market === id))) error = 'Position closed · Start again';
    const { equity } = account.value;
    if (equity !== null) before = ratio(gross, equity);
    if (equity !== null && !error) after = ratio(remaining, equity);
  } else if (edits) error = 'Waiting for current positions and equity';
  function submit() {
    if (!error && changes.length && !review) show(changes);
  }
  function clear() {
    save(null);
    show(null);
  }
  const head = edits && (
    <>
      <div className="keepHead">
        {error ? (
          <small className="warn" role="alert">
            {error}
          </small>
        ) : (
          <>
            <small>Size to keep</small>
            <small title="Gross position value at mark divided by current equity">Leverage</small>
            <b>
              {before} → {after}
            </b>
          </>
        )}
        <button onClick={clear}>
          Cancel <kbd>Esc</kbd>
        </button>
        <button className="active" disabled={!!error || !changes.length} onClick={submit}>
          Review{changes.length ? ' (' + changes.length + ')' : ''} <kbd>{ENTER}</kbd>
        </button>
      </div>
    </>
  );
  const batch = review && <Batch changes={review} close={() => show(null)} done={clear} />;
  return { edits, save, enabled, bad, submit, clear, head, window: batch };
}
export const KeepContext = createContext<ReturnType<typeof useKeep>>(null!);
export function SizeCell({ row: r }: { row: Position }) {
  const k = useContext(KeepContext),
    name = base(r.market),
    input = useRef<HTMLInputElement>(null);
  const size = (
    <>
      {units(r.size)} <small className="sizeUnit">{name}</small>
    </>
  );
  const item = k.edits?.[r.market],
    bad = k.bad.has(r.market);
  function begin() {
    // Focus before the next keystroke, even if the next paint is delayed.
    if (!k.edits) flushSync(() => k.save({}));
    input.current?.select();
  }
  return (
    <td
      className="keepSize"
      onClick={(e) => {
        if (e.target !== e.currentTarget || !k.enabled) return;
        e.stopPropagation();
        begin();
      }}
    >
      {!k.edits ? (
        k.enabled ? (
          <button className="keepStart" title="Size to keep · Amount or %" aria-label={'Size to keep for ' + name} onClick={begin}>
            {size}
          </button>
        ) : (
          size
        )
      ) : (
        <>
          <div aria-hidden>{size}</div>
          <input
            ref={input}
            aria-label={'Keep ' + name}
            value={item?.raw ?? r.size}
            aria-invalid={bad}
            className={bad ? 'warn' : item && item.raw !== r.size ? 'active' : ''}
            onFocus={(e) => e.target.select()}
            onChange={(e) => k.save({ ...k.edits, [r.market]: { row: item?.row ?? r, raw: e.target.value.trim() } })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Tab') {
                const all = [...e.currentTarget.closest('table')!.querySelectorAll<HTMLInputElement>('.keepSize input')];
                const i = all.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1);
                if (all[i]) {
                  e.preventDefault();
                  all[i].select();
                } else if (i === all.length) {
                  e.preventDefault();
                  const confirm = e.currentTarget.closest('.ledger')?.querySelector<HTMLButtonElement>('.keepHead .active:enabled');
                  if (confirm) confirm.focus();
                  else all[0]?.select();
                }
              } else if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') k.clear();
                else if (!e.repeat) k.submit();
              }
            }}
          />
        </>
      )}
    </td>
  );
}

function Batch({ changes, close, done }: { changes: Change[]; close: () => void; done: () => void }) {
  const p = usePlug(),
    now = useNow(),
    held = useFeed(p.holds),
    ps = useFeed(p.positions);
  const [seals, set] = useState<Reviewed[]>(),
    [error, fail] = useState(''),
    [answers, report] = useState<string[]>();
  const lock = useRef(false),
    [busy, wait] = useState(false);
  useEffect(() => {
    let here = true;
    void Promise.all(
      changes.map(async (c) => {
        const s = await p.review(c.draft);
        if ('refused' in s) throw Error(s.words);
        if (!s.preview.size || cmp(sub(c.row.size, c.left), s.preview.size) !== 0) throw Error('Size changed. Review again.');
        return s;
      }),
    ).then(
      (s) => {
        if (here) set(s);
      },
      (e) => {
        if (here) fail(e.message || 'Check your connection.');
      },
    );
    return () => {
      here = false;
    };
  }, [changes, p]);
  const stale =
    ps.is !== 'known' ||
    held.is !== 'known' ||
    changes.some(
      (c) =>
        !same(
          c.row,
          val(ps)?.find((r) => r.market === c.row.market),
        ) || val(held)?.some((h) => h.market === c.row.market),
    );
  const all = changes.filter((c) => cmp(c.left, '0') === 0).map((c) => base(c.row.market)),
    go = useRef<HTMLButtonElement>(null);
  // As in every review: Enter confirms once the words have been there for a moment.
  useEffect(() => {
    if (!seals) return;
    const t = window.setTimeout(() => {
      if (document.activeElement?.closest('.statement,.window') && !document.activeElement.closest('button'))
        go.current?.focus({ preventScroll: true });
    }, 400);
    return () => window.clearTimeout(t);
  }, [seals]);
  const expired = seals?.some((s) => now >= goodUntil(s));
  async function send() {
    if (lock.current || !seals || stale || expired) return;
    lock.current = true;
    wait(true);
    const results = await Promise.all(
      seals.map(async (s) => {
        try {
          const out = await p.send(s);
          return out.result === 'accepted' ? 'Filled ' + units(out.filled) + (out.price ? ' at ' + units(out.price) : '') : out.words;
        } catch {
          return 'Unconfirmed · Check positions before trying again.';
        }
      }),
    );
    report(results);
    wait(false);
  }
  return (
    <Window
      kind="review"
      title={answers ? 'Receipt' : 'Review · Size to keep'}
      busy={busy}
      beside={!!answers}
      close={answers ? done : close}
    >
      <p className="statement" tabIndex={-1} data-start>
        Reduce {changes.length} position{changes.length === 1 ? '' : 's'} at market.{' '}
        {all.length ? 'Closing ' + all.join(' and ') + ' also cancels its waiting orders.' : 'Waiting orders stay open.'}
      </p>
      {changes.map(({ row: r, left }, i) => {
        const s = seals?.[i];
        return (
          <div className="facts" key={r.market}>
            <Pair
              name={
                <b>
                  {base(r.market)} · {r.side}
                </b>
              }
            >
              {units(r.size)} → <b>{units(left)}</b>
            </Pair>
            {answers ? (
              <p>{dollars(answers[i]!)}</p>
            ) : (
              s && (
                <>
                  <Pair name="Close · Est. fee">
                    {units(s.preview.size)} · {costs(s.preview.fee)}
                  </Pair>
                  {s.preview.earns && (
                    <Pair name="Result">
                      <b className={tone(s.preview.earns.amount)}>{makes(s.preview.earns.amount)}</b>
                    </Pair>
                  )}
                  {s.preview.worst && <Pair name="Worst price">{units(s.preview.worst)}</Pair>}
                  {[...(s.changed ?? []), ...s.preview.problems.map((x) => x.words)].map((x, i) => (
                    <p key={i} className="warn">
                      {dollars(x)}
                    </p>
                  ))}
                </>
              )
            )}
          </div>
        );
      })}
      {answers ? (
        <button className="primary" onClick={done}>
          Done
        </button>
      ) : error || expired || (stale && !busy) ? (
        <>
          <p className="warn">{error || (expired ? 'Review expired.' : 'Check open positions and pending orders.')}</p>
          <button className="minor" onClick={close}>
            Back
          </button>
        </>
      ) : (
        <button
          ref={go}
          disabled={!seals || busy}
          className="primary danger"
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
          onClick={send}
        >
          {busy ? (
            'Sending…'
          ) : seals ? (
            <>
              Confirm reductions <kbd>{ENTER}</kbd>
            </>
          ) : (
            'Checking orders…'
          )}
        </button>
      )}
    </Window>
  );
}
