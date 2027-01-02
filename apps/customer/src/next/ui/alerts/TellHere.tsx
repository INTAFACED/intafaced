/**
 * "Shall we tell you on this phone?", with one button, right where an alert, a trade with a stop or an order that waits was just made. One press asks the
 * browser, and one real message follows at once, so that they see it work. The same on the phone, on the laptop, and on the desk.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type JSX, type ReactNode } from 'react';
import { browserHost } from '../../../features/notifications/screen/push-device.ts';
import { askPermission } from '../../../features/notifications/screen/push-setup.ts';
import { newRings, rangSays } from '../../base/alerts.ts';
import { price } from '../../base/format.ts';
import { still } from '../../base/known.ts';
import { timeWords } from '../../base/locale.ts';
import type { Visit } from '../../base/house.ts';
import { inTheirChat, tellHere, type Moment } from '../../base/tell-here.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known, Live, MarketId, Plug } from '../../plug.ts';
import type { Alert, Alerts } from '../../plug/markets.ts';
import { PUSH_NEEDS_CODE } from '../../plug/person.ts';
import type { Answer, Telling } from '../../plug/person.ts';
import {
  allowOf,
  askOf,
  asksAgain,
  canOf,
  deviceOf,
  hearsElsewhere,
  kindOf,
  onHomeScreen,
  placeStands,
  unseenOf,
  type Can,
  type Place,
} from './offer.ts';
import './tell-here.css';

const UNREAD: Live<Telling> = still<Telling>({ is: 'loading' });
const told = <T,>(one: Known<T> | undefined): T | null => (one && 'value' in one ? one.value : null);
/** Counted apart for their protected money: whoever said no after an alert was never asked about that. */
const asksOf = (plug: Plug, moment?: Moment) => (moment === 'protected' ? plug.kept?.('tell-protected', 0) : plug.kept?.('tell-asks', 0));
const placeOf = (plug: Plug) => plug.kept?.<Place | null>('tell-place', null);

const useTelling = (plug: Plug): Telling | null => told(useLive(plug.person?.telling ?? UNREAD));
function useCan(plug: Plug, moment: Moment): Can {
  const telling = useTelling(plug);
  return plug.mode !== 'watching' && plug.person?.can('tell me by') ? canOf(telling, moment) : 'cant';
}

const ICON = {
  // As an iPhone draws them, so that they are found by their look.
  share: 'M12 15V3m0 0L8.200 6.800M12 3l3.800 3.800M8 10H6v11h12V10h-2',
  add: 'M7 3.500h10a3.500 3.500 0 0 1 3.500 3.500v10a3.500 3.500 0 0 1-3.500 3.500H7A3.500 3.500 0 0 1 3.500 17V7A3.500 3.500 0 0 1 7 3.500zM12 8.200v7.600M8.200 12h7.600',
  bell: 'M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4',
} as const;
const Icon = ({ of }: { of: keyof typeof ICON }): JSX.Element => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d={ICON[of]} />
  </svg>
);

type Phase =
  | { is: 'ask' }
  | { is: 'steps' }
  | { is: 'asking' }
  | { is: 'sending' }
  | { is: 'sent' }
  | { is: 'unseen' }
  /** It hasn't come: they can still say that it did, with the digits in it. */
  | { is: 'late'; wrong?: string }
  | { is: 'no'; words: string };

/** The question and whatever follows on its button. `first`: with the question and "Not now". Else only the button, for whoever has said no. */
function Offer({
  plug,
  moment,
  market,
  first,
  inside,
  over,
}: {
  plug: Plug;
  moment: Moment;
  market: MarketId | null;
  first: boolean;
  inside: boolean;
  over(): void;
}): JSX.Element | null {
  const device = useMemo(() => deviceOf(), []),
    can = useCan(plug, moment),
    reach = useTelling(plug),
    too = hearsElsewhere(reach) || inTheirChat(reach),
    [phase, go] = useState<Phase>({ is: 'ask' }),
    [code, type] = useState(''),
    here = useRef(true),
    person = plug.person,
    hereIs = `this ${device.name}`;
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const to = (next: Phase): void => void (here.current && go(next)),
    heard = (answer: Answer): void =>
      to(
        answer.result === 'done'
          ? { is: 'sent' }
          : answer.result === 'refused' && answer.code === PUSH_NEEDS_CODE
            ? { is: 'late' }
            : { is: 'no', words: 'words' in answer ? answer.words : 'No response. Try again.' },
      ),
    broke = (): void => to({ is: 'no', words: 'No response. Try again.' });
  const send = (): void => {
    go({ is: 'sending' });
    void person?.do({ do: 'tell me by', way: 'push', to: 'this-device' }).then(heard, broke);
  };
  const press = (): void => {
    if (can === 'quiet') {
      go({ is: 'sending' });
      person
        ?.do({ do: 'tell me about', id: kindOf(moment), way: 'push', on: true })
        .then((answer) => (answer.result === 'done' ? over() : heard(answer)), broke);
      return;
    }
    if (can === 'iphone') {
      const asset = market === null ? null : told(plug.daily?.asset(market).read());
      placeOf(plug)?.set({ at: Date.now(), to: asset ? { room: 'coin', part: asset.id } : null });
      go({ is: 'steps' });
      return;
    }
    go({ is: 'asking' });
    // The browser asks only from within the press itself, so nothing may come before it.
    askPermission(browserHost()).then((said) => {
      if (said === 'granted') send();
      else
        to({
          is: 'no',
          words:
            said === 'denied'
              ? `This browser blocks our notifications. ${allowOf(device)}`
              : 'Nothing was allowed yet, so nothing reaches you with the app closed.',
        });
    }, broke);
  };
  const confirm = (e: FormEvent): void => {
    e.preventDefault();
    void person
      ?.do({ do: 'tell me by', way: 'push', to: code.trim() })
      .then(
        (answer) =>
          answer.result === 'done' ? to({ is: 'sent' }) : to({ is: 'late', wrong: 'words' in answer ? answer.words : 'No answer.' }),
        broke,
      );
  };

  if (phase.is === 'ask') {
    // What reaches them already, or never will, asks nothing.
    if (can === 'here' || can === 'cant' || can === 'unread') return null;
    if (can === 'never') return inside ? <Said words={`This browser can’t show messages on ${hereIs} while the app is closed.`} /> : null;
    if (can === 'blocked')
      return (
        <Said words={`This browser blocks our notifications on ${hereIs}. ${allowOf(device)}`}>
          <Go press={press}>Try again</Go>
          {inside ? null : <Quiet press={over}>Close</Quiet>}
        </Said>
      );
    if (can === 'quiet')
      return (
        <Said words={`${kindOf(moment) === 'orders' ? 'Orders' : 'Alerts'} are switched off for ${hereIs}.`}>
          <Go press={press}>Tell me here</Go>
          {inside ? null : <Quiet press={over}>Not now</Quiet>}
        </Said>
      );
    return first ? (
      <Said ask words={askOf(moment, device, inside, too)}>
        <Go press={press}>Yes, tell me</Go>
        <Quiet press={over}>Not now</Quiet>
      </Said>
    ) : (
      <Said>
        <Go press={press}>Tell me on {hereIs}</Go>
      </Said>
    );
  }
  if (phase.is === 'steps')
    return (
      <Said ask words={`An ${device.system === 'ipad' ? 'iPad' : 'iPhone'} shows messages only from an app on its home screen. Two steps:`}>
        <ol>
          <li>
            <Icon of="share" />
            <span>
              Press <b>Share</b>
              <small>On newer ones it is behind the three dots</small>
            </span>
          </li>
          <li>
            <Icon of="add" />
            <span>
              Press <b>Add to Home Screen</b>
              <small>On newer ones it is under View More</small>
              <small>Then open INTAFACED from there and sign in</small>
            </span>
          </li>
        </ol>
        <p>We keep your place and ask you again there.</p>
        <Quiet press={over}>Got it</Quiet>
      </Said>
    );
  if (phase.is === 'asking')
    return (
      <Said
        words={
          /Mac|PC|computer/.test(device.name)
            ? 'Your browser asks you now: press Allow. No question to see? Press the bell in the address line.'
            : 'You are asked now: press Allow.'
        }
      />
    );
  if (phase.is === 'sending') return <Said words={can === 'quiet' ? 'Turning it on…' : 'Sending you a first message…'} />;
  if (phase.is === 'sent')
    return (
      <Said good words={`Done. We just sent a message to ${hereIs}: “This is how we tell you”.`}>
        <Go press={over}>I saw it</Go>
        <Quiet press={() => go({ is: 'unseen' })}>I didn’t</Quiet>
      </Said>
    );
  if (phase.is === 'unseen')
    return (
      <Said words={`We sent it and ${hereIs} keeps it back. ${unseenOf(device)}`}>
        <Go press={send}>Send it again</Go>
        <Quiet press={over}>Close</Quiet>
      </Said>
    );
  if (phase.is === 'late')
    return (
      <Said words={phase.wrong ?? `Our message hasn’t come yet. ${unseenOf(device)}`}>
        <form onSubmit={confirm}>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="Its six digits"
            aria-label="The six digits in our message"
            value={code}
            onChange={(e) => type(e.target.value)}
          />
          <button type="submit" className="tellme-go" disabled={code.trim().length < 6}>
            It came
          </button>
        </form>
        <Quiet press={send}>Send it again</Quiet>
        <Quiet press={over}>Close</Quiet>
      </Said>
    );
  return (
    <Said words={phase.words}>
      <Go press={press}>Try again</Go>
      <Quiet press={over}>Close</Quiet>
    </Said>
  );
}
function Said({ words, children, ask, good }: { words?: string; children?: ReactNode; ask?: boolean; good?: boolean }): JSX.Element {
  return (
    <div className="tellme-said">
      {words ? (
        <p role="status">
          {ask || good ? <Icon of="bell" /> : null}
          <span>{words}</span>
        </p>
      ) : null}
      {children ? <div className="tellme-do">{children}</div> : null}
    </div>
  );
}
const Go = ({ press, children }: { press(): void; children: ReactNode }): JSX.Element => (
  <button type="button" className="tellme-go" onClick={press}>
    {children}
  </button>
);
const Quiet = ({ press, children }: { press(): void; children: ReactNode }): JSX.Element => (
  <button type="button" onClick={press}>
    {children}
  </button>
);

export interface TellInsideProps {
  plug: Plug;
  moment?: 'alert' | 'protected' | 'leave';
  market?: MarketId | null;
  /** Over a list of alerts: only its button. */
  small?: boolean;
}
/** Under the words of an alert that was just set, or over a list of them. */
export function TellInside({ plug, moment = 'alert', market = null, small = false }: TellInsideProps): JSX.Element {
  const asks = useMemo(() => asksOf(plug, moment), [plug, moment]),
    can = useCan(plug, moment),
    [first, set] = useState(() => !small && asksAgain(moment, told(asks?.read()) ?? 0)),
    [turn, again] = useState(0),
    counted = useRef(false);
  useEffect(() => (small ? undefined : tellHere.stands()), [small]);
  useEffect(() => {
    if (counted.current || !first || (can !== 'ask' && can !== 'iphone' && can !== 'blocked')) return;
    counted.current = true;
    asks?.set((told(asks.read()) ?? 0) + 1);
  }, [asks, can, first]);
  return (
    <div className="tellme">
      <Offer
        key={turn}
        plug={plug}
        moment={moment}
        market={market}
        first={first}
        inside
        over={() => {
          set(false);
          again(turn + 1);
        }}
      />
    </div>
  );
}

/** Hears of what is new in a list from the moment it was first read. What stood there before was there without a question. */
function newIn<T>(
  live: Live<readonly T[]> | undefined,
  of: (one: T) => { key: string; market: MarketId } | null,
  hear: (market: MarketId) => void,
) {
  if (!live) return () => undefined;
  let seen: Set<string> | null = null;
  const look = (): void => {
    const now = live.read();
    if (now.is !== 'known') return;
    const all = now.value.flatMap((one) => of(one) ?? []),
      fresh = seen && all.find((one) => !seen!.has(one.key));
    seen = new Set([...(seen ?? []), ...all.map((one) => one.key)]);
    if (fresh) hear(fresh.market);
  };
  look();
  return live.watch(look);
}
/** So long an alert's own form has to stand there with the question, before this asks it. */
const OWN_FORM_MS = 900;

const NO_ALERTS: Live<Pick<Alerts, 'list'>> = still({ is: 'known', value: { list: [] }, at: 0 });
/** An alert that rings while they are here is said here: they were promised that, and with messages off nothing else says it. */
function Rang({ plug, go }: { plug: Plug; go(to: Visit): void }): JSX.Element | null {
  const alerts = useLive<Pick<Alerts, 'list'>>(plug.daily?.alerts ?? NO_ALERTS),
    [rings] = useState(newRings),
    [said, say] = useState<readonly Alert[]>([]);
  useEffect(() => {
    if (plug.mode === 'watching' || alerts.is !== 'known') return;
    const fresh = rings(alerts.value.list);
    if (fresh.length) say((all) => [...all, ...fresh]);
  }, [alerts, plug.mode, rings]);
  const one = said[0];
  if (!one) return null;
  const m = told(plug.markets.read())?.find((x) => x.id === one.market),
    name = m?.base ?? one.market.split(':').pop()!.split('-')[0]!,
    over = (): void => say((all) => all.slice(1));
  return (
    <aside className="tellme tellme-bar tellme-rang" role="alert">
      <div className="tellme-said">
        <p>
          <Icon of="bell" />
          {rangSays(one, name, m ? price(one.price, m.priceStep(one.price)) : one.price)}
          {one.rang ? ` · ${timeWords(one.rang.at, { hour: '2-digit', minute: '2-digit' })}` : ''}
        </p>
        <div className="tellme-do">
          <button
            type="button"
            className="tellme-go"
            onClick={() => {
              over();
              go({ room: 'coin', part: one.market });
            }}
          >
            Show {name}
          </button>
          <button type="button" onClick={over}>
            Close
          </button>
        </div>
      </div>
    </aside>
  );
}

/**
 * One small bar at the foot of whatever page they are on, and nothing at all until one of those moments. It covers no sheet and stops no press. `desk`:
 * it says itself what rang, with its sound, and a receipt there that asks the same takes the bar's place.
 */
export default function TellHost({ desk = false, ...on }: { plug: Plug; desk?: boolean; go(to: Visit): void }): JSX.Element {
  return (
    <>
      <Asks {...on} desk={desk} />
      {desk ? null : <Rang {...on} />}
    </>
  );
}
function Asks({ plug, desk, go }: { plug: Plug; desk: boolean; go(to: Visit): void }): JSX.Element | null {
  const [now, show] = useState<{ moment: Moment; market: MarketId | null } | null>(null),
    open = useRef(false),
    opened = useRef(location.pathname),
    asks = useMemo(() => asksOf(plug), [plug]);
  open.current = now !== null;
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const ask = (moment: Moment, market: MarketId | null = null): void => {
      if (open.current || document.visibilityState !== 'visible' || !asks || (desk && tellHere.isAsked())) return;
      const before = told(asks.read()) ?? 0,
        can = plug.person?.can('tell me by') ? canOf(told(plug.person.telling?.read()), moment) : 'cant';
      if (!asksAgain(moment, before) || (can !== 'ask' && can !== 'iphone' && can !== 'blocked')) return;
      open.current = true;
      asks.set(before + 1);
      show({ moment, market });
    };
    const daily = plug.daily?.alerts,
      stops = [
        tellHere.hear((moment) => ask(moment)),
        newIn(
          plug.positions,
          (p) => (p.stop ? { key: `${p.market}:${p.side}`, market: p.market } : null),
          (market) => ask('trade', market),
        ),
        newIn(
          plug.waits,
          (w) => ({ key: w.id, market: w.market }),
          (market) => ask('wait', market),
        ),
        newIn(
          plug.orders,
          (o) => (!o.closesOnly && (o.kind === 'limit' || o.role === 'entry') ? { key: o.id, market: o.market } : null),
          (market) => ask('wait', market),
        ),
        newIn(
          daily && {
            read: () => {
              const all = daily.read();
              return 'value' in all ? { ...all, value: all.value.list } : all;
            },
            watch: (f) => daily.watch(f),
          },
          (a) => (a.state === 'watching' && !a.fresh ? { key: a.id, market: a.market } : null),
          (market) => {
            clearTimeout(soon);
            soon = setTimeout(() => void (tellHere.isAsked() || ask('alert', market)), OWN_FORM_MS);
          },
        ),
      ];
    return () => {
      clearTimeout(soon);
      for (const stop of stops) stop();
    };
  }, [plug, asks, desk]);
  // On the phone and in the other rooms a sheet covers the bar. Nothing covers it on the desk.
  useEffect(() => (desk ? tellHere.onStands(() => show(null)) : undefined), [desk]);

  // The app on the home screen is another one to an iPhone, and opens at Home: it asks them there until they answer, and then takes them back to what they did.
  useEffect(() => {
    const place = placeOf(plug),
      telling = plug.person?.telling;
    if (!place || !telling || !onHomeScreen()) return;
    const look = (): void => {
      if (open.current || !placeStands(told(place.read()), Date.now())) return;
      const can = canOf(told(telling.read()), 'home');
      if (can === 'here') place.set(null);
      if (can !== 'ask') return;
      open.current = true;
      show({ moment: 'home', market: null });
    };
    const stops = [place.watch(look), telling.watch(look)];
    look();
    return () => {
      for (const stop of stops) stop();
    };
  }, [plug]);
  const answered = (): void => {
    if (now?.moment === 'home') {
      const place = placeOf(plug),
        to = told(place?.read())?.to;
      place?.set(null);
      // Whoever went somewhere else meanwhile stays there.
      if (to?.room === 'coin' && typeof to.part === 'string' && location.pathname === opened.current) go({ room: 'coin', part: to.part });
    }
    show(null);
  };

  return now ? (
    <aside className="tellme tellme-bar" aria-label="Being told with the app closed">
      <Offer key={now.moment} plug={plug} moment={now.moment} market={now.market} first inside={false} over={answered} />
    </aside>
  ) : null;
}
