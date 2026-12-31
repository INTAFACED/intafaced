/** The review of several sizes to keep, and what the exchange did with each. */
import { useEffect, useRef, useState } from 'react';
import type { Reviewed } from '../../../plug';
import { cmp, sub } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { goodUntil } from '../../../base/good-until';
import { ENTER } from '../../../base/keys';
import { base, costs, makes, Pair, tone, units, useFeed, useNow, usePlug, val } from '../core';
import { Window } from '../look';
import { same, type Change } from './Keep';

export function KeepReview({ changes, close, done }: { changes: Change[]; close: () => void; done: () => void }) {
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
