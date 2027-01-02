/** The Get paid room, once for the laptop and the phone. Each brings its own panes (`Box`) and says how a payment opens another room. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type RefObject } from 'react';
import { backOf, clearBack, NO_YES } from '../../../get-paid/back.ts';
import { inviteFor, takeInviteOf } from '../../../get-paid/invite.ts';
import { freeSaid, type FreeSaid } from '../../../get-paid/free-said.ts';
import { sellSaid, type Reading } from '../../../get-paid/sell-said.ts';
import { dayOf, PER, sum } from '../../../get-paid/words.ts';
import { useLive } from '../../../base/use-live.ts';
import { Leaves } from '../leaves.tsx';
import type { Ahead, Arrived as Let, Morning, MyTrading, Offer } from '../../../plug/rooms/get-paid.ts';
import { Sign } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { WalletAsking } from '../../pay/wallet-asks.tsx';
import { Letter, Sum } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { ByHand, Link, OfferPage } from './offer.tsx';
import { Receipt } from './receipt.tsx';
import { Buying, Mine } from './buying.tsx';
import { CameRow, HereIs, No, useGo, useHere, type Here } from './kit.tsx';
import { billFor, InvoicePage } from './invoice.tsx';
import { Month } from './month.tsx';
import { IntoNeeds, needsOwn, OwnFirst, PaidIntoPage, PaidIntoRow } from './paid-into.tsx';
import { TheySee } from './they-see.tsx';
import { TradingPage } from './trading.tsx';
import { WebPage } from './web.tsx';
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
    <HereIs.Provider value={here}>
      {who === null ? null : <Leaves key={who} sales={here.engine} />}
      {who === null ? <Outside buys={at.startsWith('buy-')} /> : <Yours key={who} at={at} />}
    </HereIs.Provider>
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
          <p className="rk-note">{now.is === 'unknown' ? now.why : 'Loading payments'}</p>
        </Box>
      </div>
    );
  if (kind === 'trading' && morning.trading) return <TradingPage trading={morning.trading} />;
  if (kind === 'into' && morning.paidInto) return <PaidIntoPage into={morning.paidInto} morning={morning} />;
  if (kind === 'invoice' && needsOwn(morning.paidInto))
    return (
      <div className="gr one">
        <Box className="gr-main">
          <OwnFirst />
        </Box>
      </div>
    );
  if (kind === 'web') return <WebPage />;
  if (kind === 'invoice') return <InvoicePage />;
  if (kind === 'transfers') return <Transfers hands={morning.hands ?? []} />;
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
          <p className="rk-note">Nothing found here.</p>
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
        <p className="rk-note">{came?.says ?? (busy ? 'Connecting the bot' : back === null ? NO_YES : ' ')}</p>
        <No words={no} />
        <button type="button" className="press" onClick={() => to('')}>
          Get paid
        </button>
      </Box>
    </div>
  );
}
/** What came by transfer to whoever sells at a till or in a web shop and has no link. Each stands beside the last sale before it. */
function Transfers({ hands }: { hands: NonNullable<Morning['hands']> }): JSX.Element {
  const { Box, to } = useHere();
  return (
    <div className="gr one">
      <Box className="gr-main">
        <header className="gr-top">
          <button type="button" className="m-copy" onClick={() => to('')}>
            ← Get paid
          </button>
        </header>
        <p className="rk-note">
          {hands.length === 0 ? 'No transfers left to match.' : 'Each transfer is listed under your last sale before it.'}
        </p>
      </Box>
      {hands.map((h) => (
        <ByHand key={h.code} code={h.code} title={h.title} />
      ))}
    </div>
  );
}
function Home({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { offers, came, buys, needs, short, ahead, paidInto } = morning,
    sells = offers.length > 0 || came.length > 0,
    [line, type] = useState(''),
    [reading, read] = useState<Chosen>(null),
    asks = useRef<HTMLInputElement>(null),
    way = useWays(morning),
    calls = needs.length + short.length > 0 || paidInto?.next !== undefined || paidInto?.pausedAt !== undefined,
    // Nothing came and nobody waits: two panes, as tall as what is in them, instead of an empty third.
    still = came.length === 0 && !calls,
    // The newest that takes anybody. An invoice is one client's own, and a made-up one stands here only while there is no other.
    open = offers.filter((o) => o.state === 'open' && o.kind !== 'invoice' && !o.moved),
    shown = open.find((o) => !isExample(o)) ?? open[0];
  return (
    <div className={`gr${sells ? (still ? ' calm' : ' full') : ' fresh'}`}>
      <div className="gr-col">
        <Box className="gr-main">
          <WalletAsking />
          {sells ? <Arrived morning={morning} late={late} /> : null}
          {ahead && ahead.count > 0 ? (
            <div className="gr-ahead">
              <p>
                <span>Scheduled, next 31 days</span>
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
                  {sum(shown.amount)} {shown.every ? PER[shown.every] : 'one-time'}
                </span>
              </p>
              <Link url={engine.urlOf(shown)} />
            </div>
          ) : null}
          {needsOwn(paidInto) ? <OwnFirst /> : <Sell first={!sells} text={line} type={type} asks={asks} chosen={reading} choose={read} />}
          {sells ? (
            <div className="gr-ways">
              {way.transfers}
              {way.till}
              {way.invoice}
              {way.web}
              {way.shop}
              {way.into}
            </div>
          ) : null}
        </Box>
        {sells
          ? null
          : [way.transfers, way.till, way.invoice, way.web, way.shop, way.into, way.example].map((one, i) =>
              one ? <Box key={i}>{one}</Box> : null,
            )}
      </div>
      {sells && !still ? (
        <div className="gr-col">
          {calls ? <Needs morning={morning} /> : null}
          <Box title="Recent payments" className="gr-list last">
            {came.length === 0 ? <p className="rk-note">None since yesterday. New ones appear here within seconds.</p> : null}
            {came.map((c) => (
              <CameRow key={c.id} came={c} offers={offers} press={() => to(`paid-${c.code}.${c.id}`)} />
            ))}
            {morning.more > 0 ? <p className="rk-note">{morning.more} more, included in the total.</p> : null}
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
            <Box title="Payment links" className={`gr-list${buys.length > 0 ? '' : ' last'}`}>
              {offers.map((o) => (
                <OfferRow key={o.id} offer={o} came={came} press={() => to(`link-${o.id}`)} />
              ))}
              {offers.length < FEW ? (
                <div className="gr-ideas">
                  <p className="rk-note">{offers.length === 0 ? 'Create a link people can pay with.' : 'Sell something else'}</p>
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
            <Box title="Your purchases" className="gr-list last">
              {buys.map((p) => (
                <button key={p.id} type="button" className="gr-row" onClick={() => to(`mine-${p.id}`)}>
                  <Letter of={p.leader.handle ?? p.title} dim={p.state === 'over'} />
                  <span>
                    <b>{p.title}</b>
                    <small>{stateOf(p)}</small>
                  </span>
                  <span className="much">
                    <b>{sum(p.amount)}</b>
                    <small>{p.every ? PER[p.every] : 'one-time'}</small>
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
  none: 'Show your real profit and loss on your payment pages.',
  reading: 'Reading your trades from the exchange.',
  shown: 'Visible on your payment pages. Updated weekly.',
  failed: 'Not shown. See why.',
};
/** Under so many links there is room for ideas. */
const FEW = 3;
/** The other ways in: whoever stands in front of them, and a look at how it goes. */
function useWays({
  offers,
  practice,
  trading,
  paidInto,
  hands = [],
}: Morning): Record<'transfers' | 'till' | 'invoice' | 'web' | 'shop' | 'example' | 'trading' | 'into', JSX.Element | null> {
  const { has, go, to } = useHere(),
    came = hands.reduce((n, { count }) => n + count, 0);
  return {
    transfers:
      came > 0 ? (
        <button type="button" className="gr-row gr-way" onClick={() => to('transfers')}>
          <i className="rk-dot" aria-hidden>
            <Sign of="in" />
          </i>
          <span>
            <b>Sent without the link</b>
            <small>{came === 1 ? '1 transfer to match or refund.' : `${came} transfers to match or refund.`}</small>
          </span>
          <Sign of="go" />
        </button>
      ) : null,
    into: paidInto ? <PaidIntoRow into={paidInto} press={() => to('into')} /> : null,
    trading: trading ? (
      <button type="button" className="gr-row gr-way" onClick={() => to('trading')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="chart" />
        </i>
        <span>
          <b>{trading.state === 'none' ? 'Show trading record' : 'Trading record'}</b>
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
          <small>In person: enter the amount and let them scan the code.</small>
        </span>
        <Sign of="go" />
      </button>
    ) : null,
    invoice: (
      <button type="button" className="gr-row gr-way" onClick={() => to('invoice')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="link" />
        </i>
        <span>
          <b>Send an invoice</b>
          <small>For one customer, with its lines and a due date.</small>
        </span>
        <Sign of="go" />
      </button>
    ),
    web: (
      <button type="button" className="gr-row gr-way" onClick={() => to('web')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="wallet" />
        </i>
        <span>
          <b>Online shop</b>
          <small>WooCommerce orders, refunds and a file for your accountant.</small>
        </span>
        <Sign of="go" />
      </button>
    ),
    shop: has('shop') ? (
      <button type="button" className="gr-row gr-way" onClick={() => go('shop')}>
        <i className="rk-dot" aria-hidden>
          <Sign of="wallet" />
        </i>
        <span>
          <b>Your shop in Indonesia</b>
          <small>Customers scan a QRIS code. You get rupiah.</small>
        </span>
        <Sign of="go" />
      </button>
    ) : null,
    example: practice && !offers.some((o) => isExample(o) && o.state === 'open') ? <Example /> : null,
  };
}
function Arrived({ morning, late }: { morning: Morning; late: boolean }): JSX.Element {
  const { arrived, parts, coming } = morning,
    { spends } = useHere(),
    where = parts !== null && parts.got !== '0' ? partsSay(parts, spends) : '',
    says =
      arrived === null
        ? 'Total unknown. Check again when the network responds.'
        : late
          ? 'Updated a moment ago. Refreshing.'
          : [coming ? arrives(coming) : null, members(morning)].filter(Boolean).join(' ') || (parts?.got === '0' ? 'No payments yet.' : '');
  return (
    <div className="gr-sum" aria-live="polite">
      <h2>{parts !== null && parts.back !== '0' ? 'Net since yesterday' : 'Received since yesterday'}</h2>
      <Sum>{arrived === null ? '–' : sum(arrived)}</Sum>
      {where === '' ? null : <p className="rk-note">{where}</p>}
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
    <Box title={count > 0 ? 'Upcoming payments' : 'Ending memberships'} className="gr-list">
      <p className="rk-note">{count > 0 ? 'Authorized by your members. They can cancel before the date.' : 'No payments scheduled.'}</p>
      {days.slice(0, MOST_DAYS).map((d) => (
        <div key={d.day} className="gr-row">
          <i className="rk-dot" aria-hidden>
            <Sign of="clock" />
          </i>
          <span>
            <b>{d.day}</b>
            <small>{d.count === 1 ? '1 payment' : `${d.count} payments`}</small>
          </span>
          <span className="much">
            <b className="dim">{sum(d.amount)}</b>
          </span>
        </div>
      ))}
      {days.length > MOST_DAYS ? (
        <p className="rk-note">
          {days.length - MOST_DAYS === 1 ? '1 more day' : `${days.length - MOST_DAYS} more days`}, included in the total.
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
      {goes.length + more > MOST_GO ? <p className="rk-note">{goes.length + more - MOST_GO} more memberships ending.</p> : null}
    </Box>
  );
}
const GOES: Record<Ahead['goes'][number]['why'], (day: string) => string> = {
  stopped: (day) => `Canceled, access until ${day}`,
  unsigned: (day) => `Paid until ${day}. No payment authorized after that`,
  price: (day) => `Paid until ${day}. Has to authorize your lower price`,
  out: (day) => `Not in the group. Paid until ${day}, and not charged again before they join`,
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
          <b>{busy ? 'One moment' : 'Try an example'}</b>
          <small>A separate group where made-up people join and pay. See it from both sides.</small>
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
      {first ? <h2 className="gr-asks">What are you selling?</h2> : null}
      <div className="rk-line">
        <input
          ref={asks}
          value={text}
          maxLength={160}
          autoComplete="off"
          enterKeyHint="go"
          aria-label="Product and price"
          placeholder={first ? 'Trading group 50 a month' : 'Product and price: “One hour 120”'}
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
            <b>{title || 'Name it'}</b>
            <small>
              {said.no ??
                (amount === null
                  ? 'Add a price.'
                  : title === ''
                    ? 'Write the name before the price.'
                    : every === null
                      ? `${sum(amount)}, one-time payment`
                      : `${freeDays === 0 ? '' : freeDays === 1 ? '1 day free, then ' : `${freeDays} days free, then `}${sum(amount)} ${PER[every]} per member, until canceled`)}
            </small>
          </span>
          {said.readings.length > 0 ? null : (
            <button type="submit" className="press" disabled={!ready || busy}>
              {busy ? 'One moment' : 'Create link'}
            </button>
          )}
        </div>
      )}
      {said.readings.length > 0 ? (
        <div className="gr-lines asks">
          {said.readings.map((is) => (
            <button key={`${is.amount} ${is.every ?? ''}`} type="button" onClick={() => choose({ of: text, is })}>
              <b>{`${sum(is.amount)} ${is.every === null ? 'one-time' : PER[is.every]}`}</b>
              <small>{is.title || 'No name yet'}</small>
            </button>
          ))}
        </div>
      ) : null}
      <No words={no} />
      {first ? <p className="rk-note">Anyone with the link can pay into your wallet, with or without an account. No fee.</p> : null}
    </form>
  );
}
const TRY: readonly (readonly [string, string])[] = [
  ['Trading group 50 a month', 'Membership with access to your Telegram group or Discord server'],
  ['One hour with me 120', 'One-time payment'],
  ['Weekly calls 15 a week', 'Weekly, until canceled'],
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

function Needs({ morning: { needs, short, came, offers, paidInto } }: { morning: Morning }): JSX.Element {
  const { Box, to } = useHere();
  return (
    <Box title="Action needed" className="gr-list">
      {paidInto ? <IntoNeeds into={paidInto} press={() => to('into')} /> : null}
      {needs.map((n) => {
        const pay = came.find((c) => c.id === n.payment),
          offer = offers.find((o) => (n.offer === undefined ? o.group !== null && o.group.id === n.group : o.id === n.offer)),
          press = pay ? () => to(`paid-${pay.code}.${pay.id}`) : offer ? () => to(`link-${offer.id}`) : null;
        return (
          <button
            key={`${n.what} ${n.payment ?? n.group ?? n.offer ?? ''}`}
            type="button"
            className="gr-row"
            disabled={press === null}
            onClick={() => press?.()}
          >
            <i className="rk-dot" aria-hidden>
              <Sign of={n.what === 'twice' || n.what === 'stray' || n.what === 'back' || n.what === 'by_hand' ? 'in' : 'people'} />
            </i>
            <span>
              <b className="wraps">{n.words}</b>
              {n.what === 'twice' ? (
                <small>If one was a mistake, refund it.</small>
              ) : n.what === 'stray' ? (
                <small>No purchase attached. Refund it if you don’t know what it’s for.</small>
              ) : null}
            </span>
          </button>
        );
      })}
      {short.map((s) => (
        <div key={s.member} className="gr-row">
          <Letter of={s.name} dim />
          <span>
            <b>{s.name}: past due</b>
            <small>Access ends {timeOf(s.until)} unless they pay. Nothing for you to do.</small>
          </span>
          <span className="much">
            <b className="dim">{sum(s.amount)}</b>
          </span>
        </div>
      ))}
    </Box>
  );
}
function OfferRow({ offer: o, came, press }: { offer: Offer; came: Morning['came']; press(): void }): JSX.Element {
  const off = o.state !== 'open',
    count =
      o.kind === 'member'
        ? `${o.members} ${o.members === 1 ? 'member' : 'members'}`
        : o.members === 0
          ? 'No payments yet'
          : `${o.members} ${o.members === 1 ? 'payment' : 'payments'}`,
    bill = o.invoice;
  return (
    <button type="button" className="gr-row" onClick={press}>
      <Letter of={bill?.to ?? o.title} dim={off} />
      <span>
        <b translate="no">{o.title}</b>
        <small>
          {o.state === 'ended'
            ? 'Ended'
            : o.moved && !o.paid
              ? 'Pays your old wallet. Create a new link'
              : o.state === 'closed'
                ? `Closed to new members · ${count}`
                : o.group?.state === 'trouble'
                  ? 'The group’s bot isn’t working'
                  : bill
                    ? billFor({ ...o, invoice: bill }, came)
                    : count}
        </small>
      </span>
      <span className="much">
        <b>{sum(o.amount)}</b>
        <small>{o.every ? PER[o.every] : bill ? bill.number : 'one-time'}</small>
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
          <h2 className="gr-asks">Sign in to pay from your wallet</h2>
          <p className="rk-note">You see the product and the price before you pay.</p>
          <button type="button" className="press" onClick={door}>
            Sign in
          </button>
        </Box>
      </div>
    );
  return (
    <div className="gr one">
      <Box className="gr-main">
        <h2 className="gr-asks">Get paid with a link</h2>
        <p className="rk-note">
          For memberships, services or invoices. People pay into your wallet, with or without an account, and join your group automatically.
        </p>
        <button type="button" className="press" onClick={door}>
          Sign in to get paid
        </button>
      </Box>
    </div>
  );
}
