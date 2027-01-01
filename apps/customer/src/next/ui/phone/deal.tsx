/** One trade on the phone: its picture, what it made, what is protected, and every step of it. */
import { Suspense, lazy, type JSX } from 'react';
import { coverAll } from '../../base/cover.ts';
import { isWithout } from '../../base/fired.ts';
import { stopAction, stopNoun } from '../../base/stop-words.ts';
import { AGAIN, lostOf, useAgain } from '../columns/again.ts';
import { signed, standsOf, useDeal } from '../columns/deal.tsx';
import { nameOf } from '../columns/deal-words.ts';
import { Face, Fact, Part, Row, Sign, Words, day, many, tone, usePlug } from '../columns/kit.tsx';
import type { DealPage } from '../columns/landed.ts';
import { timeWords } from '../columns/locale.ts';
import { TradeNote } from '../columns/note.tsx';
import { reachTitle, useReach } from '../columns/reach.ts';
import { GuardedNow } from '../columns/record.tsx';
import { Why } from '../columns/state.tsx';
import { coinOf, idOf, type Page } from '../columns/trail.ts';
import { DealChart } from '../glass/deal-chart.tsx';
import { Steps } from '../glass/stage-deal.tsx';
import { useOpens } from './opens.ts';

const PayMyself = lazy(() => import('../rooms/payday/win-row.tsx'));
const HIGH = Math.round(Math.max(210, Math.min(290, innerHeight * 0.28)));
export function PhoneDeal({ market, id, at }: DealPage & { at: number }): JSX.Element {
  const plug = usePlug(),
    open = useOpens(),
    t = useDeal(market, id),
    { d, p, m, b } = t;
  const all = p ? coverAll(p) : null,
    again = useAgain(lostOf(d)),
    reach = useReach(plug, d);
  const acts: [string, Page, string?][] = p
    ? [
        ...(all ? [['Cover it', { k: 'sure', draft: all }, 'main'] satisfies [string, Page, string]] : []),
        [
          stopAction(Boolean(p.stop), p.side),
          { k: 'exit', id: idOf(plug, market), market, what: 'stop' },
          /* bright only when it is certain that there is none */ isWithout(p) ? 'main' : '',
        ],
        ['Close half', { k: 'sure', draft: { do: 'close', market, share: '0.5', kind: 'market' } }, 'half-size'],
        ['Close', { k: 'sure', draft: { do: 'close', market, share: '1', kind: 'market' } }, 'close-all'],
      ]
    : [];
  return (
    <>
      <div className="sh-body deal">
        <header>
          <Face of={b} share={m?.group === 'stock'} />
          <div className="title">
            <h2>{d ? nameOf(d, b) : b}</h2>
            <p>{d ? standsOf(d) : 'This trade'}</p>
          </div>
          {t.figure ? (
            <div className="figure">
              <b className={tone(t.figure.value)}>{signed(t.figure.value)}</b>
              <p>{t.figure.counts}</p>
            </div>
          ) : null}
        </header>
        {d ? (
          <>
            <div className="d-chart" style={{ height: HIGH }}>
              <DealChart d={d} m={m} liquidation={p?.liquidation ?? null} narrow />
            </div>
            {d.asks ? (
              <Words warn>Something you sent has no answer yet. We keep asking the exchange, and it isn’t sent again.</Words>
            ) : null}
            {p ? (
              <>
                <Part name="Now" b={`${many(p.size, 8)} ${b}`} />
                <GuardedNow market={market} as={Fact} />
                {t.bare && p.stop ? (
                  <Fact name={`Without a ${stopNoun(p.side)}`}>
                    <span className="warn">
                      {many(t.bare, 8)} {b}
                    </span>
                  </Fact>
                ) : null}
              </>
            ) : null}
            {t.sum.length ? (
              <>
                <Part name="What it made" />
                {t.sum.map((x) => (
                  <Fact key={x.name} name={x.name}>
                    {x.whole ? <b className={tone(x.value, 6)}>{x.says}</b> : x.says}
                  </Fact>
                ))}
              </>
            ) : null}
            {d.is === 'closed' ? (
              <Suspense fallback={null}>
                <PayMyself
                  of={d}
                  draw={(words, button, to) => (
                    <>
                      <Part name="Pay yourself" />
                      <Words>{words}</Words>
                      <div className="pay-my">
                        <button type="button" className="go" onClick={() => open(to, at)}>
                          {button}
                        </button>
                      </div>
                    </>
                  )}
                />
              </Suspense>
            ) : null}
            {reach.length ? (
              <>
                <Part name={reachTitle(reach)} />
                {reach.map((x) => (
                  <Fact key={x.name} name={x.name}>
                    <span className={x.value ? tone(x.value) : ''}>{x.says}</span>
                  </Fact>
                ))}
              </>
            ) : null}
            {plug.notes && d.openedAt !== null ? (
              <>
                <Part name="Your note" />
                <TradeNote key={d.openedAt} of={{ market, openedAt: d.openedAt }} />
              </>
            ) : null}
            {t.asked.length ? (
              <>
                <Part name="What you asked for" b={`${day(d.asked!.at)}, ${timeWords(d.asked!.at)}`} />
                {t.asked.map((x) => (
                  <Fact key={x.name} name={x.name}>
                    {x.value}
                  </Fact>
                ))}
              </>
            ) : null}
            <Part name="What happened" />
            <Steps said={t.said} />
            {d.gaps.map((g) => (
              <Words key={g} warn>
                {g}
              </Words>
            ))}
            {again ? <Row id="again" press={again} face={<Sign of="clock" />} name={AGAIN} /> : null}
            <Row id="coin" to={coinOf(plug, market)} face={<Face of={b} />} name={`Open market · ${m?.name ?? b}`} />
          </>
        ) : (
          <Why what="This trade" of={[t.live]} />
        )}
        <div className={acts.length ? 'sh-end tall' : 'sh-end'} />
      </div>
      {acts.length ? (
        <div className="c-acts nodrag">
          <div className="c-bar float">
            {acts.map(([w, page, k]) => (
              <button key={w} type="button" className={k ?? ''} onClick={() => open(page, at)}>
                {w}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
