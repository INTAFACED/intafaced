/** The Get paid room, once for the laptop and the phone. Each brings its own panes (`Box`) and says how a payment opens another room. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type RefObject } from 'react';
import { backOf, clearBack, NO_YES } from '../../../get-paid/back.ts';
import { inviteFor, takeInviteOf } from '../../../get-paid/invite.ts';
import { freeSaid, type FreeSaid } from '../../../get-paid/free-said.ts';
import { sellSaid, type Reading } from '../../../get-paid/sell-said.ts';
import { dayOf, PER, sum } from '../../../get-paid/words.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Ahead, Arrived as Let, Morning, MyTrading, Offer } from '../../../plug/rooms/get-paid.ts';
import { Sign } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { Letter, Sum } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { Link, OfferPage } from './offer.tsx';
import { Receipt } from './receipt.tsx';
import { Buying, Mine } from './buying.tsx';
import { CameRow, HereIs, No, useGo, useHere, type Here } from './kit.tsx';
import { Month } from './month.tsx';
import { TheySee } from './they-see.tsx';
import { TradingPage } from './trading.tsx';
import { arrives, partsSay, byDay, EXAMPLE, isExample, stateOf, timeOf } from './says.ts';
import './room.css';

export function Room({ at, ...here }: Here & Pick<ScreenProps, 'at'>): JSX.Element {
  const { user } = here.engine,
    who = useSyncExternalStore(user.watch, user.read, user.read);
  // Whoever passes this address on doesn't pass on the place that is kept for them.
  useLayoutEffect(() => {
    takeInviteOf(at);
    clearBack(at);
  }, [at]);
  return (
    <HereIs.Provider value={here}>{who === null ? <Outside buys={at.startsWith('buy-')} /> : <Yours key={who} at={at} />}</HereIs.Provider>
  );
}
function Yours({ at }: { at: string }): JSX.Element {
  const { engine, Box, to } = useHere(),
    now = useLive(engine.morning),
    morning = known(now),
    [kind = '', id = ''] = at.split(/-(.*)/s);
  if (kind === 'buy' && id) {
    // `buy-<code>.<invite>.<months>`, and either can be left out: whoever proposed a time has it picked, and nobody else's page is longer for it.
    const [code = '', given, months] = id.split('.'),
      invite = given || inviteFor(code);
    return (
      <Buying
        key={id}
        code={code}
        {...(invite ? { invite } : {})}
        {...(/^[1-9]\d?$/.test(months ?? '') ? { months: Number(months) } : {})}
      />
    );
  }
  if (!morning)
    return (
      <div className="gr one">
        <Box>
          <p className="rk-note">{now.is === 'unknown' ? now.why : 'Reading what came in'}</p>
        </Box>
      </div>
    );
  if (kind === 'trading' && morning.trading) return <TradingPage trading={morning.trading} />;
  if (kind === 'discord') return <FromDiscord given={id} />;
  if (kind === 'link') {
    const offer = morning.offers.find((o) => o.id === id);
    if (offer) return <OfferPage key={id} offer={offer} morning={morning} />;
  }
  if (kind === 'paid') {
    const [code = '', payment = ''] = id.split('.');
    if (code && payment) return <Receipt key={id} code={code} id={payment} />;
  }
  if (kind === 'mine') {
    const purchase = morning.buys.find((p) => p.id === id);
    if (purchase) return <Mine key={id} purchase={purchase} />;
  }
  if (at)
    return (
      <div className="gr one">
        <Box>
          <p className="rk-note">There is nothing of yours here.</p>
          <button type="button" className="press quiet" onClick={() => to('')}>
            Get paid
          </button>
        </Box>
      </div>
    );
  return <Home morning={morning} late={now.is === 'old'} />;
}

/** A leader comes back from Discord, where they let our bot into their server. */
function FromDiscord({ given }: { given: string }): JSX.Element {
  const { engine, Box, to } = useHere(),
    [back] = useState(() => backOf(given)),
    { busy, no, run } = useGo(),
    [came, set] = useState<Let | null>(null),
    asked = useRef(false);
  useEffect(() => {
    if (back === null || asked.current) return;
    asked.current = true;
    void run(() => engine.arrive('discord', back)).then((done) => done && set(done));
  }, [back, engine, run]);
  return (
    <div className="gr one">
      <Box>
        <p className="rk-note">{came?.says ?? (busy ? 'Our bot takes its place' : back === null ? NO_YES : ' ')}</p>
        <No words={no} />
        <button type="button" className="press" onClick={() => to('')}>
          Get paid
        </button>
      </Box>
    </div>
  );
}
function Home({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { offers, came, buys, needs, short, ahead } = morning,
    sells = offers.length > 0 || came.length > 0,
    [line, type] = useState(''),
    [reading, read] = useState<Chosen>(null),
    asks = useRef<HTMLInputElement>(null),
    way = useWays(morning),
    calls = needs.length + short.length > 0,
    // Nothing came and nobody waits: two panes, as tall as what is in them, instead of an empty third.
    still = came.length === 0 && !calls,
    // The newest that takes anybody. An invoice is one client's own, and a made-up one stands here only while there is no other.
    open = offers.filter((o) => o.state === 'open' && o.kind !== 'invoice'),
    shown = open.find((o) => !isExample(o)) ?? open[0];
  return (
    <div className={`gr${sells ? (still ? ' calm' : ' full') : ' fresh'}`}>
      <div className="gr-col">
        <Box className="gr-main">
          {sells ? <Arrived morning={morning} late={late} /> : null}
          {ahead && ahead.count > 0 ? (
            <div className="gr-ahead">
              <p>
                <span>Signed for the month ahead</span>
                <b>{sum(ahead.amount)}</b>
              </p>
              <Month ahead={ahead} />
            </div>
          ) : null}
          {shown ? (
            <div className="gr-share">
              <p>
                <b>{shown.title}</b>
                <span>
                  {sum(shown.amount)} {shown.every ? PER[shown.every] : 'once'}
                </span>
              </p>
              <Link url={engine.urlOf(shown.code)} />
            </div>
          ) : null}
          <Sell first={!sells} text={line} type={type} asks={asks} chosen={reading} choose={read} />
          {sells && way.till ? <div className="gr-ways">{way.till}</div> : null}
        </Box>
        {sells ? null : [way.till, way.example].map((one, i) => (one ? <Box key={i}>{one}</Box> : null))}
      </div>
      {sells && !still ? (
        <div className="gr-col">
          {calls ? <Needs morning={morning} /> : null}
          <Box title="What came in" className="gr-list last">
            {came.length === 0 ? <p className="rk-note">Nothing since yesterday. It stands here seconds after somebody pays.</p> : null}
            {came.map((c) => (
              <CameRow key={c.id} came={c} press={() => to(`paid-${c.code}.${c.id}`)} />
            ))}
            {morning.more > 0 ? <p className="rk-note">And {morning.more} more, counted above.</p> : null}
          </Box>
        </div>
      ) : calls ? (
        <Needs morning={morning} />
      ) : null}
      {sells || calls || buys.length > 0 ? null : (
        <div className="gr-col">
          <TheySee typed={line.trim() === '' ? null : saidOf(line, reading)} />
        </div>
      )}
      {sells || buys.length > 0 ? (
        <div className="gr-col">
          {ahead ? <Next ahead={ahead} offers={offers} to={to} /> : null}
          {sells ? (
            <Box title="Your links" className={`gr-list${buys.length > 0 ? '' : ' last'}`}>
              {offers.map((o) => (
                <OfferRow key={o.id} offer={o} press={() => to(`link-${o.id}`)} />
              ))}
              {offers.length < FEW ? (
                <div className="gr-ideas">
                  <p className="rk-note">{offers.length === 0 ? 'One line makes a link that people pay by.' : 'Something else to sell?'}</p>
                  <Tries
                    press={(idea) => {
                      type(idea);
                      asks.current?.focus();
                    }}
                  />
                </div>
              ) : null}
              {way.trading || way.example ? (
                <div className="gr-ways">
                  {way.trading}
                  {way.example}
                </div>
              ) : null}
            </Box>
          ) : null}
          {buys.length > 0 ? (
            <Box title="What you pay for" className="gr-list last">
              {buys.map((p) => (
                <button key={p.id} type="button" className="gr-row" onClick={() => to(`mine-${p.id}`)}>
                  <Letter of={p.leader.handle ?? p.title} dim={p.state === 'over'} />
                  <span>
                    <b>{p.title}</b>
                    <small>{stateOf(p)}</small>
                  </span>
                  <span className="much">
                    <b>{sum(p.amount)}</b>
                    <small>{p.every ? PER[p.every] : 'once'}</small>
                  </span>
                </button>
              ))}
            </Box>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
const WAYS: Record<MyTrading['state'], string> = {
  none: 'What you really made or lost, on the page of everything you sell.',
  reading: 'Being read from the exchange.',
  shown: 'Stands on your page, and is read again every week.',
  failed: 'Not shown. Look why.',
};
/** Under so many links there is room for ideas. */
const FEW = 3;
/** The other ways in: whoever stands in front of them, and a look at how it goes. */
function useWays({ offers, practice, trading }: Morning): Record<'till' | 'example' | 'trading', JSX.Element | null> {
  const { has, go, to } = useHere();
  return {
    trading: trading ? (
      <button type="button" className="gr-row gr-way" onClick={() => to('trading')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="chart" />
        </i>
        <span>
          <b>{trading.state === 'none' ? 'Show how you trade' : 'How you trade'}</b>
          <small>{WAYS[trading.state]}</small>
        </span>
        <Sign of="go" />
      </button>
    ) : null,
    till: has('till') ? (
      <button type="button" className="gr-row gr-way" onClick={() => go('till')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="card" />
        </i>
        <span>
          <b>Take a payment</b>
          <small>Somebody stands in front of you. Type the sum, and they scan it.</small>
        </span>
        <Sign of="go" />
      </button>
    ) : null,
    example: practice && !offers.some((o) => isExample(o) && o.state === 'open') ? <Example /> : null,
  };
}
function Arrived({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { arrived, parts, coming } = morning,
    says =
      arrived === null
        ? 'The network can’t be read right now, so there is no sum. Nothing is lost.'
        : late
          ? 'This is from a moment ago. We keep asking.'
          : [coming ? arrives(coming) : null, members(morning)].filter(Boolean).join(' ') || (parts?.got === '0' ? 'Nothing yet.' : '');
  return (
    <div className="gr-sum" aria-live="polite">
      <h2>{parts !== null && parts.back !== '0' ? 'Kept since yesterday' : 'Arrived since yesterday'}</h2>
      <Sum>{arrived === null ? '–' : sum(arrived)}</Sum>
      {parts !== null && parts.got !== '0' ? <p className="rk-note">{partsSay(parts)}</p> : null}
      {says === '' ? null : <p className="rk-note">{says}</p>}
    </div>
  );
}
/** What members have signed for the days ahead, and who goes. A promise, so nothing of it is green and nothing is called money that came. */
function Next({ ahead, offers, to }: { ahead: Ahead; offers: readonly Offer[]; to(at: string): void }): JSX.Element | null {
  const { Box } = useHere(),
    { count, goes, more } = ahead,
    days = byDay(ahead),
    link = (id: string): Offer | undefined => offers.find((o) => o.id === id);
  if (count === 0 && goes.length === 0) return null;
  return (
    <Box title={count > 0 ? 'What comes by itself' : 'Whose time ends'} className="gr-list">
      <p className="rk-note">
        {count > 0 ? 'Signed by your members, for these days. They can stop before that.' : 'Nothing comes by itself in these days.'}
      </p>
      {days.slice(0, MOST_DAYS).map((d) => (
        <div key={d.day} className="gr-row">
          <i className="rk-dot" aria-hidden>
            <Sign of="clock" />
          </i>
          <span>
            <b>{d.day}</b>
            <small>{d.count === 1 ? 'One payment' : `${d.count} payments`}</small>
          </span>
          <span className="much">
            <b className="dim">{sum(d.amount)}</b>
          </span>
        </div>
      ))}
      {days.length > MOST_DAYS ? (
        <p className="rk-note">
          And {days.length - MOST_DAYS === 1 ? 'one more day' : `${days.length - MOST_DAYS} more days`}, counted above.
        </p>
      ) : null}
      {goes.slice(0, MOST_GO).map((g) => {
        const offer = link(g.offer),
          line = (
            <>
              <Letter of={g.name} dim />
              <span>
                <b>{g.name}</b>
                <small>{GOES[g.why](dayOf(g.at))}</small>
              </span>
            </>
          );
        return offer ? (
          <button key={g.member} type="button" className="gr-row" onClick={() => to(`link-${offer.id}`)}>
            {line}
          </button>
        ) : (
          <div key={g.member} className="gr-row">
            {line}
          </div>
        );
      })}
      {goes.length + more > MOST_GO ? <p className="rk-note">And {goes.length + more - MOST_GO} more whose time ends.</p> : null}
    </Box>
  );
}
const GOES: Record<Ahead['goes'][number]['why'], (day: string) => string> = {
  stopped: (day) => `Leaves on ${day}`,
  unsigned: (day) => `Paid until ${day}, and has signed for nothing after it`,
  price: (day) => `Paid until ${day}. Signs your lower price first`,
  out: (day) => `Isn’t in the group. Paid until ${day}, and not charged again before they are`,
};
const MOST_DAYS = 6,
  MOST_GO = 5;
const members = ({ members: { now, fresh, left } }: Morning): string | null =>
  now + fresh + left === 0
    ? null
    : `${now} ${now === 1 ? 'member' : 'members'}${fresh ? `, ${fresh} new` : ''}${left ? `, ${left} left` : ''}.`;

/** A link of its own to see how it goes. Nobody made up ever stands among the members of one they send out. */
function Example(): JSX.Element {
  const { engine, to } = useHere(),
    [opened] = useState(() => Date.now()),
    { busy, no, run } = useGo(),
    make = (): void =>
      void run(async () => {
        const group = await engine.connect('telegram', opened);
        if (!('done' in group)) return group;
        // The bot is let into the made-up group here, so that whoever pays gets into something.
        const { id, door } = group.done,
          chat = door === null ? null : await engine.practice.chat(door, 'open');
        if (chat && !('done' in chat)) return chat;
        return engine.make({ opened, title: EXAMPLE, amount: '50', kind: 'member', every: 'month', group: id });
      }).then((offer) => offer && to(`link-${offer.id}`));
  return (
    <>
      <button type="button" className="gr-row gr-way" disabled={busy} onClick={make}>
        <i className="rk-dot" aria-hidden>
          <Sign of="people" />
        </i>
        <span>
          <b>{busy ? 'One moment' : 'See it with an example'}</b>
          <small>A group of its own. Made-up people join and pay, so you see what your members and you see.</small>
        </span>
        <Sign of="go" />
      </button>
      <No words={no} />
    </>
  );
}
/** What they pressed holds for the line as it stood then: another letter, and it is read anew. */
type Chosen = { readonly of: string; readonly is: Reading } | null;
const saidOf = (text: string, chosen: Chosen): FreeSaid =>
  freeSaid(text, (rest) => (chosen?.of === text ? { ...chosen.is, no: null, readings: [] } : sellSaid(rest)));
/** What somebody sells, in one line. What was understood stands under it, and only the press makes the link. */
function Sell({
  first,
  text,
  type,
  asks,
  chosen,
  choose,
}: {
  first: boolean;
  text: string;
  type(line: string): void;
  asks: RefObject<HTMLInputElement | null>;
  chosen: Chosen;
  choose(is: Chosen): void;
}): JSX.Element {
  const { engine, to } = useHere(),
    // One line is one link, however often it is pressed and whatever happens to the answer.
    [opened, open] = useState(() => Date.now()),
    { busy, no, run } = useGo(),
    said = saidOf(text, chosen),
    { title, amount, every, freeDays } = said,
    ready = said.no === null && title !== '' && amount !== null,
    make = (): void => {
      if (!ready || amount === null) return;
      void run(() =>
        engine.make({ opened, title, amount, ...(every === null ? { kind: 'once' } : { kind: 'member', every, freeDays }) }),
      ).then((offer) => {
        if (!offer) return;
        type('');
        open(Date.now());
        to(`link-${offer.id}`);
      });
    };
  return (
    <form
      className="gr-sell"
      onSubmit={(e) => {
        e.preventDefault();
        make();
      }}
    >
      {first ? <h2 className="gr-asks">What do you sell, and for how much?</h2> : null}
      <div className="rk-line">
        <input
          ref={asks}
          value={text}
          maxLength={160}
          autoComplete="off"
          enterKeyHint="go"
          aria-label="What you sell, and for how much"
          placeholder={first ? 'Trading group 50 a month' : 'Sell something: “One hour 120”'}
          onChange={(e) => type(e.target.value)}
        />
      </div>
      {text.trim() === '' ? (
        first ? (
          <Tries press={type} />
        ) : null
      ) : (
        <div className="gr-said" role="status">
          <span>
            <b>{title || 'What is it?'}</b>
            <small>
              {said.no ??
                (amount === null
                  ? 'And for how much?'
                  : title === ''
                    ? 'Write it in front of the price.'
                    : every === null
                      ? `${sum(amount)}, once from each`
                      : `${freeDays === 0 ? '' : freeDays === 1 ? 'The first day free, then ' : `The first ${freeDays} days free, then `}${sum(amount)} ${PER[every]} from each, until they stop`)}
            </small>
          </span>
          {said.readings.length > 0 ? null : (
            <button type="submit" className="press" disabled={!ready || busy}>
              {busy ? 'One moment' : 'Make the link'}
            </button>
          )}
        </div>
      )}
      {said.readings.length > 0 ? (
        <div className="gr-lines asks">
          {said.readings.map((is) => (
            <button key={`${is.amount} ${is.every ?? ''}`} type="button" onClick={() => choose({ of: text, is })}>
              <b>{`${sum(is.amount)} ${is.every === null ? 'once' : PER[is.every]}`}</b>
              <small>{is.title || 'Without a name yet'}</small>
            </button>
          ))}
        </div>
      ) : null}
      <No words={no} />
      {first ? (
        <p className="rk-note">You get a link. Whoever opens it pays into your wallet, with or without an account. No fee.</p>
      ) : null}
    </form>
  );
}
const TRY: readonly (readonly [string, string])[] = [
  ['Trading group 50 a month', 'Members, with a place in your Telegram group or Discord server'],
  ['One hour with me 120', 'Paid once by each'],
  ['Weekly calls 15 a week', 'Goes on until they stop'],
];
const Tries = ({ press }: { press(line: string): void }): JSX.Element => (
  <div className="gr-lines">
    {TRY.map(([line, says]) => (
      <button key={line} type="button" onClick={() => press(line)}>
        <b>{line}</b>
        <small>{says}</small>
      </button>
    ))}
  </div>
);

function Needs({ morning: { needs, short, came, offers } }: { morning: Morning }): JSX.Element {
  const { Box, to } = useHere();
  return (
    <Box title="Needs you" className="gr-list">
      {needs.map((n) => {
        const pay = came.find((c) => c.id === n.payment),
          offer = offers.find((o) => o.group !== null && o.group.id === n.group),
          press = pay ? () => to(`paid-${pay.code}.${pay.id}`) : offer ? () => to(`link-${offer.id}`) : null;
        return (
          <button
            key={`${n.what} ${n.payment ?? n.group ?? ''}`}
            type="button"
            className="gr-row"
            disabled={press === null}
            onClick={() => press?.()}
          >
            <i className="rk-dot" aria-hidden>
              <Sign of={n.what === 'twice' || n.what === 'stray' || n.what === 'back' ? 'in' : 'people'} />
            </i>
            <span>
              <b className="wraps">{n.words}</b>
              {n.what === 'twice' ? (
                <small>If one was a mistake, give it back.</small>
              ) : n.what === 'stray' ? (
                <small>It bought nothing. If you don’t know what it is for, give it back.</small>
              ) : null}
            </span>
          </button>
        );
      })}
      {short.map((s) => (
        <div key={s.member} className="gr-row">
          <Letter of={s.name} dim />
          <span>
            <b>{s.name} hasn’t paid this one</b>
            <small>They are out by {timeOf(s.until)} unless it comes, and you don’t have to do anything.</small>
          </span>
          <span className="much">
            <b className="dim">{sum(s.amount)}</b>
          </span>
        </div>
      ))}
    </Box>
  );
}
function OfferRow({ offer: o, press }: { offer: Offer; press(): void }): JSX.Element {
  const off = o.state !== 'open',
    count =
      o.kind === 'member'
        ? `${o.members} ${o.members === 1 ? 'member' : 'members'}`
        : o.members === 0
          ? 'Nobody yet'
          : `Paid ${o.members === 1 ? 'once' : `${o.members} times`}`;
  return (
    <button type="button" className="gr-row" onClick={press}>
      <Letter of={o.title} dim={off} />
      <span>
        <b>{o.title}</b>
        <small>
          {o.state === 'ended'
            ? 'Ended'
            : o.state === 'closed'
              ? `Nobody new · ${count}`
              : o.group?.state === 'trouble'
                ? 'The group’s bot can’t work'
                : count}
        </small>
      </span>
      <span className="much">
        <b>{sum(o.amount)}</b>
        <small>{o.every ? PER[o.every] : 'once'}</small>
      </span>
    </button>
  );
}
function Outside({ buys }: { buys: boolean }): JSX.Element {
  const { Box, door } = useHere();
  if (buys)
    return (
      <div className="gr one">
        <Box className="gr-main">
          <h2 className="gr-asks">Sign in, and pay from your wallet here.</h2>
          <p className="rk-note">Nothing leaves before you have seen what it is and what it costs.</p>
          <button type="button" className="press" onClick={door}>
            Sign in
          </button>
        </Box>
      </div>
    );
  return (
    <div className="gr one">
      <Box className="gr-main">
        <h2 className="gr-asks">Share one link, and get paid.</h2>
        <p className="rk-note">
          For a trading group, an hour of your time or an invoice. People pay into your wallet, with or without an account, and get into
          your group by themselves.
        </p>
        <button type="button" className="press" onClick={door}>
          Sign in to get paid
        </button>
      </Box>
    </div>
  );
}
