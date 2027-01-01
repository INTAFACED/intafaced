/** A trade that came as a link, on the phone: what it says, what the reader can lose, and the ordinary review. And their own trade as such a link. */
import { useMemo, useState, type JSX } from 'react';
import { RISKS } from '../../base/risk.ts';
import { targetOf, stopOf } from '../../base/exits.ts';
import { stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import type { MarketId } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';
import { Face, cash, day, many, pct, plain, priced, tone } from '../columns/kit.tsx';
import { offOf, useGiven, useTaken } from '../columns/taken.ts';
import { PhoneCandles } from './candles.tsx';
import { makes } from './cents.ts';
import { Finger } from './finger.tsx';
import { Amount, End, Fact, GoBar, Top } from './forms.tsx';
import { useOften } from './often.ts';
import { useOpens } from './opens.ts';
import { tick } from './touch.ts';

const GRIP = (): void => {};
const SHARES = RISKS.map((x) => [pct(x, 1, false).replace('.0%', '%'), x] as const);
const Plain = ({ name, words }: { name: string; words: string }): JSX.Element => (
  <div className="sh-body">
    <div className="c-head f-head">
      <span className="c-name">
        <b>{name}</b>
      </span>
    </div>
    <p className="f-say">{words}</p>
    <div className="sh-end" />
  </div>
);

export function TakenForm({ at }: { at: number }): JSX.Element {
  const x = useTaken(),
    open = useOpens(),
    { t, a, m, preview: v, stopAt, needs } = x,
    up = t?.side === 'long',
    stop = stopOf(v),
    target = targetOf(v),
    often = useOften(a?.name ?? a?.symbol ?? '', t?.market ?? '', t?.side ?? 'long', x.mark, t?.taking.is === 'open' ? stopAt : null);
  const lines = useMemo<readonly Mark[]>(
    () => [
      ...(t ? [{ price: t.entry, word: 'Entry', kind: 'entry' as const }] : []),
      ...(stopAt ? [{ price: stopAt, word: stopCap(t?.side), kind: needs ? ('new' as const) : ('stop' as const) }] : []),
      ...(t?.target ? [{ price: t.target, word: 'Take profit', kind: 'target' as const }] : []),
    ],
    [t, stopAt, needs],
  );
  if (!t || !a || !m)
    return <Plain name="A trade for you" words={x.why ?? (t && !a && !m ? 'Its market isn’t traded here.' : 'Reading it…')} />;
  const { taking } = t,
    off = (p: string): string => pct(offOf(p, t.entry), 1),
    coin = (): void => open({ k: 'coin', id: a.id }, at),
    chart = <PhoneCandles market={t.market} m={m} span="1D" marks={lines} height={150} {...(needs ? { drag: GRIP } : {})} />;
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Face of={a.symbol} share={a.group === 'stock'} />}
          name={`${up ? 'Long' : 'Short'} ${a.name ?? a.symbol}`}
          sub={t.onRecord ? 'Shared with you' : 'Sent to you as a link'}
          market={t.market}
        />
        <div className="f-chart">
          {needs ? (
            <Finger m={m} marks={lines} drag={(p) => x.put(p)} says={<>{stopAt ? off(stopAt) : ''} from their price</>}>
              {chart}
            </Finger>
          ) : (
            chart
          )}
        </div>
        <div className="facts">
          <Fact name="They got in at">
            {priced(m, t.entry)}
            {x.moved && t.closedAt === null ? <small className="old"> {pct(x.moved, 1)} since</small> : null}
          </Fact>
          <Fact name={t.stop ? `Their ${stopNoun(t.side)}, ${off(t.stop.price)}` : `Their ${stopNoun(t.side)}`}>
            {t.stop ? priced(m, t.stop.price) : <span className="old">not said</span>}
          </Fact>
          <Fact name={t.target ? `Their target, ${off(t.target)}` : 'Their target'}>
            {t.target ? priced(m, t.target) : <span className="old">none</span>}
          </Fact>
          {t.closedAt !== null ? (
            <Fact name={`Closed ${day(t.closedAt)}`}>
              <span className={tone(t.result, 3)}>{pct(t.result, 1)}</span>
            </Fact>
          ) : null}
        </div>
        {t.stop?.part ? (
          <p className="f-say warn">
            Their {stopNoun(t.side)} is for {many(t.stop.part.covers)} of their {many(t.stop.part.of)} {a.symbol} only.
          </p>
        ) : null}
        {t.stop?.late ? <p className="f-say warn">They would be liquidated before that {stopNoun(t.side)}.</p> : null}
        {taking.is === 'open' ? (
          <>
            <Amount
              label={`Loss at the ${stopNoun(t.side)}`}
              unit="$"
              text={x.text}
              set={x.type}
              share={x.share}
              pick={x.pick}
              shares={SHARES}
              means={x.risk ? cash(x.risk) : null}
            />
            {needs ? (
              <div className="f-ends one">
                <End
                  name={stopFormLabel(t.side)}
                  on
                  pick={() => {}}
                  text={x.stop}
                  value={x.stop}
                  far={stopAt ? off(stopAt) : ''}
                  set={(p) => x.put(p ?? '')}
                  mark={x.mark}
                />
              </div>
            ) : null}
            <div className="facts">
              <Fact name={stop.at ? `If the ${stopNoun(t.side)} at ${priced(m, stop.at)} fires` : `If the ${stopNoun(t.side)} fires`}>
                {stop.makes ? <span className={tone(stop.makes)}>{makes(stop.makes)}</span> : '–'}
              </Fact>
              {t.target ? (
                <Fact name="At take profit">{target.makes ? <span className={tone(target.makes)}>{makes(target.makes)}</span> : '–'}</Fact>
              ) : null}
              <Fact name="So your size is">{v?.size ? `${many(v.size)} ${a.symbol} · ${cash(v.value)}` : '–'}</Fact>
            </div>
            {often ? <p className="f-say">{often.words}</p> : null}
            {x.trouble ? <p className="f-say warn">{plain(x.trouble)}</p> : x.note ? <p className="f-say">{plain(x.note)}</p> : null}
          </>
        ) : (
          <p className="f-say warn">{taking.words}</p>
        )}
        {t.onRecord ? null : (
          <p className="f-say old">Only these prices came with the link. It can’t say whose trade it is, or whether it is still open.</p>
        )}
        <div className="sh-end" />
      </div>
      {taking.is === 'open' ? (
        <GoBar
          off={!!x.trouble || x.busy || !v?.size}
          step={x.step}
          press={() => {
            tick(4);
            void x.take().then((draft) => draft && open({ k: 'sure', draft }, at));
          }}
          answer={x.trouble ? plain(x.trouble) : v?.size ? `${many(v.size)} ${a.symbol} · ${cash(v.value)}` : null}
        >
          {x.busy ? 'Reading the price again…' : 'Review'}
        </GoBar>
      ) : (
        <GoBar off={false} step={x.step} press={() => (x.own ? open(x.own.page, at) : coin())}>
          {x.own ? (x.own.waits ? `Wait for ${priced(m, x.own.waits)}` : 'Plan your own') : `See ${a.name ?? a.symbol}`}
        </GoBar>
      )}
    </>
  );
}

export function ShareTrade({ market }: { market: MarketId }): JSX.Element {
  const g = useGiven(market),
    { p, a, m, url } = g,
    [said, tell] = useState('');
  if (!p || !a || !m) return <Plain name="Share a trade" words={g.why ?? 'Reading it…'} />;
  const copy = (): void => {
      if (!url) return;
      void (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject(new Error('no clipboard'))).then(
        () => tell('Copied'),
        () => tell('Your phone didn’t allow it'),
      );
    },
    way = typeof navigator.share === 'function',
    name = `${p.side === 'long' ? 'Long' : 'Short'} ${a.name ?? a.symbol}`;
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Face of={a.symbol} share={a.group === 'stock'} />}
          name={`Share your ${p.side}`}
          sub={`${a.name ?? a.symbol}, and nothing else goes along`}
        />
        <div className="facts">
          <Fact name="You got in at">{priced(m, p.entry)}</Fact>
          <Fact name={stopCap(p.side)}>{g.stop ? priced(m, g.stop) : <span className="old">{g.none}</span>}</Fact>
          <Fact name="Take profit">{g.target ? priced(m, g.target) : <span className="old">{g.none}</span>}</Fact>
        </div>
        <p className="f-say">
          Not how much, not what it made, and not who you are. Whoever opens it says what they can lose, and gets their own size and their
          own review.
        </p>
        {g.note ? <p className="f-say warn">{g.note}</p> : null}
        {g.why ? <p className="f-say warn">{g.why}</p> : null}
        {way ? (
          <button type="button" className="f-link" aria-disabled={!url || undefined} onClick={copy}>
            {said || 'Copy the link'}
          </button>
        ) : null}
        <div className="sh-end" />
      </div>
      <GoBar
        off={!url}
        press={() => {
          if (!url) return;
          tick(4);
          if (!way) copy();
          else
            void navigator
              .share({ url, title: name })
              .catch((e: unknown) => (e instanceof DOMException && e.name === 'AbortError' ? undefined : copy()));
        }}
      >
        {way ? 'Send the link' : said || 'Copy the link'}
      </GoBar>
    </>
  );
}
