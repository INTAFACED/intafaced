/** The Get paid room, once for the laptop and the phone. Each brings its own panes (`Box`) and says how a payment opens another room. */
import { useState, useSyncExternalStore, type JSX } from 'react';
import { sellSaid, type Reading } from '../../../get-paid/sell-said.ts';
import { PER, sum } from '../../../get-paid/words.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import { Sign } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { Letter, Sum } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { OfferPage } from './offer.tsx';
import { Receipt } from './receipt.tsx';
import { Buying, Mine } from './buying.tsx';
import { CameRow, HereIs, No, useGo, useHere, type Here } from './kit.tsx';
import { arrives, stateOf, timeOf } from './says.ts';
import './room.css';

export function Room({ at, ...here }: Here & Pick<ScreenProps, 'at'>): JSX.Element {
  const { user } = here.engine,
    who = useSyncExternalStore(user.watch, user.read, user.read);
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
    const [code = '', invite] = id.split('.');
    return <Buying key={id} code={code} {...(invite ? { invite } : {})} />;
  }
  if (!morning)
    return (
      <div className="gr one">
        <Box>
          <p className="rk-note">{now.is === 'unknown' ? now.why : 'Reading what came in'}</p>
        </Box>
      </div>
    );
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

function Home({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { Box, has, go, to } = useHere(),
    { offers, came, buys, needs, short } = morning,
    sells = offers.length > 0 || came.length > 0;
  return (
    <div className={`gr${sells ? '' : ' fresh'}`}>
      <div className="gr-col">
        <Box className="gr-main">
          {sells ? <Arrived morning={morning} late={late} /> : null}
          <Sell first={!sells} />
        </Box>
        {needs.length + short.length > 0 ? <Needs morning={morning} /> : null}
        {has('till') ? (
          <Box>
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
          </Box>
        ) : null}
      </div>
      {sells ? (
        <div className="gr-col">
          <Box title="What came in" className="gr-list">
            {came.length === 0 ? <p className="rk-note">Nothing since yesterday. It stands here seconds after somebody pays.</p> : null}
            {came.map((c) => (
              <CameRow key={c.id} came={c} press={() => to(`paid-${c.code}.${c.id}`)} />
            ))}
            {morning.more > 0 ? <p className="rk-note">And {morning.more} more, counted above.</p> : null}
          </Box>
        </div>
      ) : null}
      {sells || buys.length > 0 ? (
        <div className="gr-col">
          {offers.length > 0 ? (
            <Box title="Your links" className="gr-list">
              {offers.map((o) => (
                <OfferRow key={o.id} offer={o} press={() => to(`link-${o.id}`)} />
              ))}
            </Box>
          ) : null}
          {buys.length > 0 ? (
            <Box title="What you pay for" className="gr-list">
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
function Arrived({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { arrived, coming } = morning;
  return (
    <div className="gr-sum" aria-live="polite">
      <h2>Arrived since yesterday</h2>
      <Sum>{arrived === null ? '–' : sum(arrived)}</Sum>
      <p className="rk-note">
        {arrived === null
          ? 'The network can’t be read right now, so there is no sum. Nothing is lost.'
          : late
            ? 'This is from a moment ago. We keep asking.'
            : [coming ? arrives(coming) : null, members(morning)].filter(Boolean).join(' ') ||
              (arrived === '0' ? 'Nothing yet.' : 'In your wallet already.')}
      </p>
    </div>
  );
}
const members = ({ members: { now, fresh, left } }: Morning): string | null =>
  now + fresh + left === 0
    ? null
    : `${now} ${now === 1 ? 'member' : 'members'}${fresh ? `, ${fresh} new` : ''}${left ? `, ${left} left` : ''}.`;

/** What somebody sells, in one line. What was understood stands under it, and only the press makes the link. */
function Sell({ first }: { first: boolean }): JSX.Element {
  const { engine, to } = useHere(),
    [text, type] = useState(''),
    // One line is one link, however often it is pressed and whatever happens to the answer.
    [opened, open] = useState(() => Date.now()),
    { busy, no, run } = useGo(),
    // What they pressed holds for the line as it stood then: another letter, and it is read anew.
    [chosen, choose] = useState<{ of: string; is: Reading } | null>(null),
    said = chosen?.of === text ? { ...chosen.is, no: null, readings: [] } : sellSaid(text),
    { title, amount, every } = said,
    ready = said.no === null && title !== '' && amount !== null,
    make = (): void => {
      if (!ready || amount === null) return;
      void run(() => engine.make({ opened, title, amount, ...(every === null ? { kind: 'once' } : { kind: 'member', every }) })).then(
        (offer) => {
          if (!offer) return;
          type('');
          open(Date.now());
          to(`link-${offer.id}`);
        },
      );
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
                      : `${sum(amount)} ${PER[every]} from each, until they stop`)}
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
  ['Trading group 50 a month', 'Members, with a place in your Telegram group'],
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
              <Sign of={n.what === 'twice' ? 'in' : 'people'} />
            </i>
            <span>
              <b className="wraps">{n.words}</b>
              {n.what === 'twice' ? <small>If one was a mistake, give it back.</small> : null}
            </span>
          </button>
        );
      })}
      {short.map((s) => (
        <div key={s.member} className="gr-row">
          <Letter of={s.name} dim />
          <span>
            <b>{s.name} hasn’t paid this one</b>
            <small>Their wallet is short. They are out by {timeOf(s.until)} unless it goes, and nobody has to do anything.</small>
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
