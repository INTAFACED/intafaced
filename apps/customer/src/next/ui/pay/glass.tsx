/** Paying people on the Mac: the same form, review and pages as on the phone, in the hand of the Money room and in the sheet over any other room. */
import { useContext, useEffect, useRef, useState, type ChangeEvent, type JSX, type ReactNode } from 'react';
import { WhichNumber } from '../columns/which-number.tsx';
import { cmp } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Payee, PayDraft } from '../../plug/pay.ts';
import { HouseIs, Sign, useOpen, usePlug, type Step } from '../columns/kit.tsx';
import { useStep } from '../columns/pieces.tsx';
import { useSpokenField } from '../../speech/field.ts';
import { InShop } from '../../speech/in-shop.tsx';
import { Meant } from '../../speech/meant.tsx';
import { useSpeech } from '../../speech/speech.ts';
import { SpeechSwitch } from '../../speech/switch.tsx';
import { useOn } from '../columns/kept.ts';
import { pressedEnter, useMeant } from '../columns/meant.ts';
import { unsureIn } from '../../base/command/field-number.ts';
import { useNumber } from '../columns/number.ts';
import { Anew } from '../columns/sure.tsx';
import { broughtFor } from '../columns/trail.ts';
import { ENTER } from '../../base/keys.ts';
import { Hold } from '../glass/hold.tsx';
import { forgetPaid } from '../glass/way-back.ts';
import { ASKED, useAsking, WalletAsking, WalletCut } from './wallet-asks.tsx';
import { useGoing } from '../glass/stage-parts.tsx';
import { Bar, Face } from './between.tsx';
import {
  agreesTo,
  COLLECTS,
  doesOf,
  ASKED_ONCE,
  factsOf,
  holds,
  GOING,
  tooLittle,
  useAct,
  useBring,
  useOnItsWay,
  useCollect,
  useLack,
  usePayItem,
  useSurePay,
  inWords,
  noWord,
} from './acts.ts';
import { pastedInto } from './elsewhere.ts';
import { cutNow, offAtFoot, LINK_DAYS, MOST_TIMES, usePayForm, type Leads, type PayAsked, type PayForm as Form } from './form.ts';
import { useTellsRoom } from './here.ts';
import type { PayWay } from '../../base/pay-said.ts';
import { letThemGo } from '../../base/stopped.ts';
import { answerOf, at as nameOf, fullDay, hasPaid, needsMe, owedOf, saysOf, stateOf, short, sum, withOf } from './words.ts';
import { changedOf, dayOf, keyOf, lastOf, meansOf, mustSays, NAME_CHANGED, namesNow, runsSay, spokenThere, whoSees } from './more-words.ts';
import { Before, Tells } from './before.tsx';
import { LimitNear } from './limit-near.tsx';
import { useRaise } from './limit-words.ts';
import { MyCode } from './my-code.tsx';
import './pay.css';

const TABS: readonly (readonly [PayWay, string])[] = [
  ['pay', 'Pay'],
  ['ask', 'Ask'],
  ['split', 'Split'],
];
const Row = ({ name, children }: { name: ReactNode; children: ReactNode }): JSX.Element => (
  <div className="m-fact">
    <span>{name}</span>
    <b>{children}</b>
  </div>
);
/** The one press of a page. Enter does the same. */
function Main({ off, press, step, children }: { off: boolean; press(): void; step?: Step | undefined; children: ReactNode }): JSX.Element {
  const go = useMeant(step?.words ?? '', !step && off, () => (step ? void step.start() : press()));
  return (
    <button key={step?.words ?? ''} type="button" className="m-go" {...go}>
      {step ? step.words : children}
      <kbd>{ENTER}</kbd>
    </button>
  );
}

// ---------------------------------------------------------------- the form
export function GlassPay({
  asked,
  address,
  line,
  flows,
}: {
  asked: PayAsked;
  /** Shows the way to an address outside, with the one that was put here. */ address(to?: Parameters<Leads['address']>[0]): void;
  /** Where what is no name is read. Left out: the room that has the line. */ line?: (text: string) => void;
  /** What it would take out of the wallet, for a picture beside it. */ flows(amount: Dec | null): void;
}): JSX.Element {
  const room = useTellsRoom(),
    f = usePayForm(asked, { address, line: line ?? room }),
    plug = usePlug(),
    { leave } = useContext(HouseIs),
    open = useOpen(),
    wallet = useStep('wallet'),
    lack = useLack(f.short),
    onItsWay = useOnItsWay(lack),
    raise = useRaise(f.short),
    bring = useBring(lack, (page) => open('bring', broughtFor(page, { k: 'pay', ...f.filled }))),
    [asking, wait] = useState(false),
    [refused, refuse] = useState<string | null>(null),
    once = useRef(false),
    speech = useSpeech(),
    { say, money } = speech,
    isSpanish = speech.lang === 'es',
    spoken = useSpokenField(f.text, f.type),
    number = useNumber(f.text, f.type, { group: true, counts: 'dollars' }),
    typed = isSpanish
      ? { value: spoken.value, left: undefined, onChange: (e: ChangeEvent<HTMLInputElement>) => spoken.hear(e.target.value) }
      : number;
  const leaves = f.draft ? f.amount : null;
  // The form takes its figure along when it goes: whatever stands in its place takes nothing out.
  useOn([leaves], () => {
    flows(leaves);
    return () => flows(null);
  });
  const press = (): void => {
    if (f.way === 'pay') {
      if (f.draft) open('go', { k: 'surepay', draft: f.draft }, true);
      return;
    }
    if (!f.request || once.current) return;
    once.current = true;
    wait(true);
    refuse(null);
    void plug
      .pay!.ask(f.request)
      .catch(noWord(ASKED_ONCE))
      .then((o) => {
        once.current = false;
        wait(false);
        if (o.result === 'accepted') open('done', { k: 'paid', id: o.item }, true);
        else {
          refuse(o.words);
          // Who has the name now stands in the form before anybody is asked.
          if (o.result === 'refused' && o.code === NAME_CHANGED) void f.lookAnew();
        }
      });
  };
  const stops = f.bad?.weight === 'stops',
    cut = cutNow(f),
    off = asking || (f.way === 'pay' ? !f.draft : !f.request),
    step = inWords(f.byThem ? letThemGo(leave) : f.way === 'pay' && !f.missing ? (wallet ?? raise ?? bring) : undefined, speech),
    enter = (e: React.KeyboardEvent): void => {
      if (pressedEnter(e) && !off && !step) press();
    };
  return (
    <div className="pay-mac" onPaste={pastedInto(f.hears)}>
      <div className="pay-ways" {...(asked.supplier ? {} : { role: 'tablist', 'aria-label': 'What you want to do' })}>
        {asked.supplier ? (
          <b>{say('Pay a supplier')}</b>
        ) : (
          TABS.map(([k, w]) => (
            <button key={k} type="button" role="tab" aria-selected={f.way === k} onClick={() => f.turn(k)}>
              {w}
            </button>
          ))
        )}
        <button type="button" className="pay-out" onClick={() => address()}>
          {say('To an address')}
        </button>
      </div>
      {f.stopped ? <p className="m-warn">{f.bad?.words}</p> : null}
      <div className={`m-amount${stops && f.bad?.field === 'amount' ? ' wrong' : ''}`}>
        <label>
          <span>{f.way === 'split' ? 'The whole bill' : f.way === 'ask' ? 'You ask for' : say(f.link ? 'In the link' : 'They get')}</span>
          <div>
            <em>{money('$')}</em>
            <input
              data-main=""
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              placeholder="0"
              value={typed.value}
              aria-invalid={stops && f.bad?.field === 'amount'}
              style={{ width: `${Math.max(1, typed.value.length * 0.94) + 0.5}ch` }}
              onChange={typed.onChange}
              {...(typed.left ? { onBlur: typed.left } : {})}
              onKeyDown={enter}
            />
          </div>
        </label>
      </div>
      {isSpanish ? <Meant of={spoken.read} pick={spoken.hear} /> : <WhichNumber value={f.text} pick={f.type} unit="$" />}
      <Who f={f} enter={enter} />
      {f.way === 'split' && f.who.length ? <Shares f={f} /> : null}
      <label className="m-line">
        <span>{say(f.supplier ? 'Invoice' : 'For')}</span>
        <input
          data-field="note"
          value={f.note}
          maxLength={120}
          placeholder={f.supplier ? say('Its number, or what it is for') : f.way === 'split' ? 'Dinner' : 'Say what it is for'}
          autoComplete="off"
          onChange={(e) => f.write(e.target.value)}
          onKeyDown={enter}
        />
      </label>
      {f.paidBefore ? <p className="m-warn">{f.paidBefore}</p> : null}
      {f.way === 'pay' && !f.link && !f.supplier && f.oftens ? <Often f={f} /> : null}
      {f.bad && !cut && !f.stopped && !offAtFoot(f) && !(f.who[0]?.noWallet && f.bad.field === 'to') ? (
        // Where the way to bring it stands right under this, a room that shows what the wallet has over the form needn't say it again (`has`).
        <p className={`${stops && !onItsWay ? 'm-warn' : 'm-note'}${lack !== null && bring && !onItsWay ? ' has' : ''}`}>
          {onItsWay ?? f.bad.words}
        </p>
      ) : null}
      {f.supplier && !f.stopped ? <LimitNear amount={f.amount} said={f.bad?.words} note="m-note" under /> : null}
      {refused ? (
        <p className="m-warn" role="alert">
          {refused}
        </p>
      ) : null}
      {cut ? (
        <WalletCut words={cut} above />
      ) : (
        <Main off={off} press={press} step={step}>
          {asking ? 'Asking' : f.does}
        </Main>
      )}
      <p className="m-note pay-foot">
        {cut
          ? ''
          : f.way !== 'pay'
            ? `Nothing leaves your account. They can pay for ${LINK_DAYS} days, or say no.`
            : ((f.now?.off ? <span className="warn has">{speech.heard(f.now.off, 'Payments can’t go out right now.')}</span> : null) ??
              (f.now?.cant ? (
                // The form says it already, as soon as it is filled in.
                f.bad?.field === 'account' ? (
                  ''
                ) : (
                  holds(f.now, speech)
                )
              ) : f.now?.most === null ? (
                say('Your available balance can’t be read right now.')
              ) : f.now && lack === null && !f.stopped ? (
                <span className="has">{holds(f.now, speech)}</span>
              ) : (
                ''
              )))}
      </p>
      {f.way === 'ask' ? <MyCode says="Or tell them your name. They can also scan this." go={(to) => open('me', to)} /> : null}
    </div>
  );
}
function Who({ f, enter }: { f: Form; enter(e: React.KeyboardEvent): void }): JSX.Element {
  const speech = useSpeech(),
    { say } = speech,
    many = f.way === 'split',
    one = many ? null : (f.who[0] ?? null);
  if (f.link)
    return (
      <div className="m-line pay-chosen">
        <Sign of="link" />
        <b>{say('Whoever has the link')}</b>
        <button type="button" onClick={() => f.byLink(false)}>
          {say('Choose a person')}
        </button>
      </div>
    );
  return (
    <>
      <label className="m-line">
        <span>{many ? 'With' : f.way === 'ask' ? 'From' : say('To')}</span>
        {one ? (
          <button
            type="button"
            className="pay-one"
            onClick={() => f.drop(one)}
            aria-label={say('{name}. Choose somebody else', { name: nameOf(one) })}
          >
            <b>{nameOf(one)}</b>
            <i aria-hidden>×</i>
          </button>
        ) : (
          <input
            data-field="name"
            value={f.query}
            placeholder={many && f.who.length ? 'Add somebody' : say('Their @handle')}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => f.seek(e.target.value)}
            onKeyDown={(e) => {
              if (!f.query) return enter(e);
              if (!pressedEnter(e)) return;
              if (f.hits.length) f.add(f.hits[0]!);
              else f.lookUp();
            }}
          />
        )}
      </label>
      {f.query ? (
        <div className="pay-found" role="status">
          {f.hits.map((p) => (
            <button key={keyOf(p)} type="button" onClick={() => f.add(p)}>
              <Face of={p} />
              <b>{nameOf(p)}</b>
              <small className={p.other ? 'warn' : ''}>
                {p.other
                  ? say('somebody else than last time')
                  : p.was
                    ? say('was {name}', { name: `@${p.was}` })
                    : (lastOf(p, speech) ?? say('you never paid them'))}
              </small>
            </button>
          ))}
          {f.none ? <p className="m-note">{f.none}</p> : null}
        </div>
      ) : null}
      {f.hunted.map((h) => (
        <div key={h.name} className="pay-hunted" role={h.is === 'looking' ? undefined : 'alert'}>
          <span>
            <b>{h.name}</b> {h.words}
          </span>
          {h.of.map((p) => (
            <button key={keyOf(p)} type="button" className="m-copy" onClick={() => f.settle(h, p)}>
              {nameOf(p)}
            </button>
          ))}
          {h.is === 'looking' ? null : (
            <button type="button" className="m-copy" onClick={() => f.settle(h, null)}>
              {say('Leave out')}
            </button>
          )}
        </div>
      ))}
      {!f.query && (many || !one) ? (
        <div className="m-chips pay-known">
          {f.way === 'pay' && f.now?.links ? (
            <button type="button" onClick={() => f.byLink(true)}>
              <Sign of="link" />
              {say('By link')}
            </button>
          ) : null}
          {f.people
            .filter((p) => !f.chosen(p))
            .slice(0, 9)
            .map((p) => (
              <button key={keyOf(p)} type="button" onClick={() => f.add(p)}>
                {p.handle}
              </button>
            ))}
        </div>
      ) : null}
      {f.who
        .flatMap((p) => changedOf(p, speech) ?? [])
        .map((words) => (
          <p key={words} className="m-warn">
            {words}
          </p>
        ))}
      {one?.noWallet && f.way === 'pay' ? (
        <p className="m-warn">
          {say('{name} has no wallet yet, so nothing can arrive.', { name: nameOf(one) })}{' '}
          {f.now?.links ? (
            <button type="button" className="pay-text" onClick={() => f.byLink(true)}>
              {say('Send them a link')}
            </button>
          ) : null}
        </p>
      ) : null}
    </>
  );
}
function Shares({ f }: { f: Form }): JSX.Element {
  return (
    <div className="pay-table">
      {f.who.map((p) => (
        <Share
          key={keyOf(p)}
          p={p}
          value={f.shares?.each.get(keyOf(p)) ?? null}
          own={f.own.get(keyOf(p)) ?? null}
          set={(t) => f.share(p, t)}
          drop={() => f.drop(p)}
        />
      ))}
      <label className="pay-mine">
        <input type="checkbox" checked={f.me} onChange={(e) => f.withMe(e.target.checked)} />
        <span>You{f.me ? '' : ', not in it'}</span>
        <b>{f.shares?.mine ? sum(f.shares.mine) : '–'}</b>
      </label>
    </div>
  );
}
function Share({
  p,
  value,
  own,
  set,
  drop,
}: {
  p: Payee;
  value: string | null;
  own: string | null;
  set(t: string | null): void;
  drop(): void;
}): JSX.Element {
  const [types, begin] = useState(false),
    typed = useNumber(own ?? '', (t) => set(t || null), { counts: 'dollars' }),
    unsure = unsureIn(own ?? '') !== null;
  return (
    <div>
      <button type="button" className="pay-off" aria-label={`Leave ${nameOf(p)} out`} onClick={drop}>
        ×
      </button>
      <span>{nameOf(p)}</span>
      <input
        className={own === null ? '' : 'own'}
        aria-label={`${nameOf(p)} pays`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="–"
        value={types || unsure ? typed.value : value ? sum(value) : ''}
        onFocus={() => begin(true)}
        onBlur={() => {
          typed.left();
          begin(false);
        }}
        onChange={typed.onChange}
      />
      <WhichNumber value={own ?? ''} pick={set} unit="$" />
    </div>
  );
}
function Often({ f }: { f: Form }): JSX.Element {
  const each: readonly (readonly [Every | null, string])[] = [
    [null, 'Once'],
    ['week', 'Every week'],
    ['month', 'Every month'],
    ...(f.every === 'day' ? ([['day', 'Every day']] as const) : []),
  ];
  return (
    <>
      <div className="m-chips">
        {each.map(([k, w]) => (
          <button key={w} type="button" aria-pressed={f.every === k} onClick={() => f.repeat(k)}>
            {w}
          </button>
        ))}
      </div>
      {f.every ? (
        <div className="m-fact pay-count">
          <span>How often in all</span>
          <button type="button" aria-label="Once less" disabled={f.times <= 2} onClick={() => f.setTimes(f.times - 1)}>
            −
          </button>
          <b aria-live="polite">{f.times} times</b>
          <button type="button" aria-label="Once more" disabled={f.times >= MOST_TIMES} onClick={() => f.setTimes(f.times + 1)}>
            +
          </button>
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- the review
export const GlassSurePay = (p: { draft: PayDraft }): JSX.Element => (
  <Anew>
    <Sure {...p} />
  </Anew>
);
function Sure({ draft }: { draft: PayDraft }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const open = useOpen(),
    speech = useSpeech(),
    { say } = speech,
    s = useSurePay(
      draft,
      (id) => open('done', { k: 'paid', id }, true),
      (page) => open('bring', broughtFor(page, { k: 'surepay', draft })),
    ),
    { r } = s;
  const asks = useAsking();
  useGoing(s.state === 'sending');
  return (
    <div className="m-form review pay-mac">
      <h3>{s.title}</h3>
      {s.no && (!s.cut || s.unsure) ? (
        <p className="m-warn">{s.no}</p>
      ) : s.before.length ? (
        <Before of={s.before} />
      ) : (
        <p className="m-lead">{r ? agreesTo(r, speech) : s.waits}</p>
      )}
      {r ? <Tells of={r} /> : null}
      {r ? (
        <div className="m-facts">
          {factsOf(r, s.most, speech).map(([k, v]) => (
            <Row key={k} name={k}>
              {v}
            </Row>
          ))}
        </div>
      ) : null}
      {r && tooLittle(r) ? <p className="m-warn">{tooLittle(r)}</p> : null}
      {r?.runs?.map((x) => (
        <p key={x.id} className="m-warn">
          {runsSay(x, r.id, speech)}
        </p>
      ))}
      {r && r.asks > 1 ? <p className="m-note">{say('Your wallet asks {n} times, once for each payment.', { n: r.asks })}</p> : null}
      {r?.must.map((m) => (
        <label key={m.id} className="m-check">
          <input type="checkbox" checked={s.given.includes(m.id)} onChange={(e) => s.agree(m.id, e.target.checked)} />
          <span>{mustSays(m, r.to, speech)}</span>
        </label>
      ))}
      <div className="r-foot">
        {s.cut ? (
          <WalletCut words={s.cut} above />
        ) : s.before[0] ? (
          <>
            <Main off={false} press={() => open('before', { k: 'paid', id: s.before[0]!.id })}>
              {say('Check it')}
            </Main>
            <button type="button" className="m-copy" onClick={() => s.agree('pay anyway', true)}>
              {say('Pay again anyway')}
            </button>
          </>
        ) : s.no && s.step ? (
          <Main off={false} press={() => {}} step={s.step}>
            {null}
          </Main>
        ) : (
          <>
            <WalletAsking />
            <Hold
              off={!s.ready || s.state !== 'read'}
              unsent={s.state === 'read' && !s.missing ? unsent : undefined}
              why={s.missing ? say('Accept the line above first.') : undefined}
              go={s.go}
            >
              {say(
                s.state === 'sending' && asks
                  ? ASKED
                  : s.state !== 'read'
                    ? GOING[s.state]
                    : draft.do === 'link'
                      ? 'Hold to make the link'
                      : 'Hold to pay',
              )}
            </Hold>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a link that came
export const GlassCollect = (): JSX.Element => (
  <InShop is>
    <Collect />
  </InShop>
);
function Collect(): JSX.Element {
  const { say, money } = useSpeech(),
    open = useOpen(),
    c = useCollect((id) => open('done', { k: 'paid', id }, true));
  return (
    <div className="m-form review pay-mac">
      <SpeechSwitch />
      <h3>{c.title}</h3>
      {c.x ? <strong className="m-sum">{money(sum(c.x.amount))}</strong> : null}
      {c.x?.note ? (
        <p className="m-lead">
          {say('For')} {c.x.note}
        </p>
      ) : null}
      <p className={c.says ? 'm-warn' : 'm-note'} role="status">
        {c.says ?? say(COLLECTS)}
      </p>
      {c.press ? (
        <Main off={c.busy} press={c.go} step={c.step}>
          {c.press}
        </Main>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- one thing between people
interface PaidAsks {
  id: string;
  /** Puts this page away: once they left a payment there is nothing more to read here. */ leave(): void;
}
export function GlassPaid(p: PaidAsks): JSX.Element {
  const x = usePayItem(p.id);
  return (
    <InShop is={spokenThere(x)}>
      <Paid {...p} />
    </InShop>
  );
}
function Paid({ id, leave }: PaidAsks): JSX.Element {
  const plug = usePlug(),
    x = usePayItem(id),
    open = useOpen(),
    a = useAct(),
    speech = useSpeech(),
    { say, money } = speech,
    [no, sayNo] = useState(false),
    isGone = x === null;
  useEffect(() => {
    if (isGone) forgetPaid(id);
  }, [isGone, id]);
  if (!x) return <p className="m-note">{say(x === null ? 'This isn’t here any more.' : 'Reading it.')}</p>;
  const says = saysOf(x, speech),
    [state, tone] = x.way === 'out' && x.kind === 'ask' ? answerOf(x) : stateOf(x, speech),
    means = meansOf(x, speech);
  return (
    <div className="m-form review pay-mac pay-paid">
      <h3>{says.title}</h3>
      <strong className="m-sum">{x.kind === 'bill' ? sum(x.got ?? '0') : money(sum(x.amount))}</strong>
      <p className={`m-lead pay-state ${says.tone}`}>
        {x.kind === 'bill' ? `of ${sum(owedOf(x))} is in` : needsMe(x) ? 'They ask for this' : state}
      </p>
      {x.kind === 'bill' ? <Bar x={x} /> : null}
      {means ? <p className={tone === 'doubt' ? 'm-warn' : 'm-note'}>{means}</p> : null}
      {namesNow(x, speech).map((words) => (
        <p key={words} className="m-note">
          {words}
        </p>
      ))}
      {x.kind === 'bill' ? (
        <div className="pay-table">
          {[...(x.parts ?? [])]
            .sort((p, q) => Number(hasPaid(p)) - Number(hasPaid(q)))
            .map((p) => {
              const [words, how] = answerOf(p),
                again = p.may.includes('remind') && (p.reminded?.next ?? 0) <= Date.now();
              return (
                <div key={p.id}>
                  <Face of={p.who} />
                  <span>{withOf(p)}</span>
                  <small className={how}>{words}</small>
                  {again || p.may.includes('take back') ? (
                    <button
                      type="button"
                      className="m-copy"
                      disabled={!!a.busy}
                      onClick={() => void a.act(p.id, again ? 'remind' : 'take back')}
                    >
                      {again ? 'Remind' : 'Let it go'}
                    </button>
                  ) : null}
                  <b>{sum(p.amount)}</b>
                </div>
              );
            })}
          {x.mine && cmp(x.mine, '0') > 0 ? (
            <div>
              <span>Your part</span>
              <b>{sum(x.mine)}</b>
            </div>
          ) : null}
        </div>
      ) : null}
      {x.kind === 'repeat' && x.each ? (
        <div className="m-facts">
          {x.each.map((e) => (
            <Row key={e.at} name={fullDay(e.at)}>
              {stateOf(e)[0]}
            </Row>
          ))}
        </div>
      ) : null}
      {x.kind === 'link' && x.way === 'out' && x.state === 'waits' ? <LinkOf url={x.url ?? null} /> : null}
      <div className="m-facts">
        {x.note && x.kind !== 'bill' ? <Row name={say('For')}>{x.note}</Row> : null}
        <Row name={say('Since')}>{speech.date(dayOf(x.at), x.at)}</Row>
        {x.reminded?.times && x.state === 'asked' ? (
          <Row name="Reminded">
            {x.reminded.times === 1 ? 'once' : `${x.reminded.times} times`}
            {x.reminded.next ? `, again from ${fullDay(x.reminded.next)}` : ', the last time'}
          </Row>
        ) : null}
      </div>
      {a.bad ? (
        <p className="m-warn" role="alert">
          {a.bad}
        </p>
      ) : null}
      {no ? <p className="m-note">{whoSees(x)} only sees that you said no. You don’t have to say why.</p> : null}
      <div className="pay-does">
        {x.may.includes('no') ? (
          no ? (
            <>
              <button
                type="button"
                className="m-copy"
                disabled={!!a.busy}
                onClick={() => void a.act(x.id, 'no').then((ok) => ok && sayNo(false))}
              >
                Say no
              </button>
              {x.may.includes('no for good') ? (
                <button
                  type="button"
                  className="m-copy"
                  disabled={!!a.busy}
                  onClick={() => void a.act(x.id, 'no for good').then((ok) => ok && sayNo(false))}
                >
                  No, and no more asking
                </button>
              ) : null}
            </>
          ) : (
            <button type="button" className="m-copy" onClick={() => sayNo(true)}>
              Say no
            </button>
          )
        ) : null}
        {(['remind', 'hurry', 'take back', 'stop', 'drop'] as const)
          .filter((k) => x.may.includes(k) && (k !== 'remind' || (x.reminded?.next ?? 0) <= Date.now()))
          .map((k) => (
            <button
              key={k}
              type="button"
              className="m-copy"
              disabled={!!a.busy}
              onClick={() => void a.act(x.id, k).then((ok) => ok && k === 'drop' && leave())}
            >
              {a.busy === `${x.id} ${k}` ? say('One moment') : say(doesOf(x, k))}
            </button>
          ))}
        {x.proof ? (
          <a className="m-copy" href={x.proof} target="_blank" rel="noreferrer">
            {say('See it on the network')}
          </a>
        ) : null}
        {x.kind === 'payment' && x.final && x.who ? (
          <button
            type="button"
            className="m-copy"
            onClick={() =>
              open('again', {
                k: 'pay',
                who: [x.who!],
                ...(x.supplier ? { supplier: plug.mode === 'practice' ? 'simulated' : 'real' } : {}),
              })
            }
          >
            {say('Pay {name} again', { name: nameOf(x.who) })}
          </button>
        ) : null}
      </div>
      {x.may.includes('again') ? (
        <Hold off={!!a.busy} go={() => void a.act(x.id, 'again')}>
          {say(a.busy ? GOING.sending : 'Hold to try it again')}
        </Hold>
      ) : null}
      {needsMe(x) || x.may.includes('finish') ? (
        <Main off={false} press={() => open('go', { k: 'surepay', draft: { do: 'answer', item: x.id } }, true)}>
          {say(x.heldBack ? 'Pay {amount} now' : 'Pay {amount}', { amount: money(short(x.amount)) })}
        </Main>
      ) : null}
    </div>
  );
}
function LinkOf({ url }: { url: string | null }): JSX.Element {
  const [copied, copy] = useState(false),
    { say } = useSpeech();
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(copy, 2000, false);
    return () => clearTimeout(t);
  }, [copied]);
  if (!url)
    return (
      <p className="m-note">{say('The link itself is only in the browser it was made in. You can still take the money back from here.')}</p>
    );
  return (
    <Main off={false} press={() => void navigator.clipboard.writeText(url).then(() => copy(true))}>
      {say(copied ? 'Copied' : 'Copy the link')}
    </Main>
  );
}
