/** The account on the phone: one tall sheet from the name, with a sheet above it for every change. */
import { useCallback, useState, type JSX } from 'react';
import { chosenName } from '../../base/named.ts';
import { InShop } from '../../speech/in-shop.tsx';
import { useSpeech } from '../../speech/speech.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Act } from '../columns/trail.ts';
import { useOpens } from '../phone/opens.ts';
import { Begin } from './begin.tsx';
import { Press } from './bits.tsx';
import { Closing } from './closing.tsx';
import { AccountForm } from './form.tsx';
import { useInTurn } from './in-turn.ts';
import { isKept, KeptSheet, State } from './kept/index.tsx';
import { Letter, Letters } from './letters.tsx';
import { MyData } from './my-data.tsx';
import { Invite } from './invite.tsx';
import { WhatIsLeft } from './left.tsx';
import { News } from './news.tsx';
import { In, Keys, Log, Others, Outside, Safe, Stranger, Trouble, useOutside, Way, Ways, You } from './parts.tsx';
import { Telling } from './telling.tsx';
import { fromTill, midway, titleOfAct } from './words.ts';
import './mark.css';
import './you.css';

/** What the shop is called, in the language of its till. */
function NameShop({ act, go, back }: { act: Act; go(act: Act): void; back(): void }): JSX.Element {
  return (
    <>
      <h2 className="y-head">{titleOfAct(act, null, useSpeech())}</h2>
      <AccountForm act={act} phone back={back} go={go} />
    </>
  );
}
const NEWS = 3;
/** The account itself. Each part comes once everything over it stands still (`in-turn.ts`). */
function Account({ go, at }: { go(act: Act): void; at: number }): JSX.Element {
  const open = useOpens(),
    person = usePlug().person,
    me = useKnown(person?.me),
    standing = useKnown(person?.standing),
    /** Somebody got in: then the steps stand right under how it is. */ broken = midway(standing),
    [left, read] = useState(false),
    wasRead = useCallback(() => read(true), []),
    stands = useInTurn(left, NEWS),
    trouble = (
      <section>
        <header>
          <h2>{broken ? 'One thing after another' : 'If something is wrong'}</h2>
        </header>
        <Trouble go={go} />
      </section>
    );
  return (
    <div className={`sh-body you phone${stands > 2 ? '' : ' y-comes'}`}>
      <h2 className="y-name">{chosenName(me?.handle) ?? 'Your account'}</h2>
      <Safe go={go}>
        <State go={go} />
      </Safe>
      <WhatIsLeft frozen={standing?.is === 'frozen'} phone read={wasRead} />
      {stands > 0 ? (
        <>
          {broken ? trouble : null}
          <Stranger />
          <section>
            <header>
              <h2>What happened</h2>
              <Press quiet small press={() => go({ do: 'news' })}>
                All of it
              </Press>
            </header>
            <News most={NEWS} open={(page) => open(page, at)} />
          </section>
        </>
      ) : null}
      {stands > 1 ? (
        <>
          <section>
            <header>
              <h2>Sign-in methods</h2>
            </header>
            <Ways go={go} />
          </section>
          <section>
            <header>
              <h2>Signed in now</h2>
              <Others go={go} />
            </header>
            <In go={go} />
          </section>
          {broken ? null : trouble}
        </>
      ) : null}
      {stands > 2 ? (
        <>
          <section>
            <header>
              <h2>You</h2>
            </header>
            <You go={go} />
          </section>
          <section>
            <header>
              <h2>Sign-ins and changes</h2>
            </header>
            <Log most={6} />
          </section>
        </>
      ) : null}
      <div className="sh-end" />
    </div>
  );
}
export function AccountSheet({ act, at }: { act: Act | undefined; at: number }): JSX.Element {
  const open = useOpens(),
    person = usePlug().person,
    kept = !!useKnown(usePlug().protected?.accounts)?.length,
    security = useKnown(act?.do === 'remove way in' ? person?.security : undefined),
    { outside, left } = useOutside(),
    back = (): void => open(null, at - 1),
    go = (to: Act): void => open({ k: 'account', act: to }, at),
    /** One change after another: the next takes the place of the one that is done. */ on = (to: Act): void =>
      open({ k: 'account', act: to }, at - 1);
  // What a change ended with stays, also when it signed this device out: that is where they read it.
  if (act && fromTill(act) && (left || !outside))
    return (
      <div className="sh-body you phone">
        <InShop is>
          <NameShop act={act} go={on} back={back} />
        </InShop>
        <div className="sh-end" />
      </div>
    );
  if (act && (left || !outside))
    return (
      <div className="sh-body you phone">
        <h2 className="y-head">{titleOfAct(act.do === 'protect' && kept ? { do: 'kept money' } : act, security)}</h2>
        {act.do === 'news' ? (
          <News open={(page) => open(page, at)} />
        ) : act.do === 'way' ? (
          <Way id={act.id ?? ''} go={on} back={back} />
        ) : act.do === 'keys' ? (
          <Keys go={go} />
        ) : act.do === 'telling' ? (
          <Telling />
        ) : act.do === 'letters' ? (
          <Letters phone go={go} />
        ) : act.do === 'letter' ? (
          <Letter phone id={act.id ?? ''} go={on} />
        ) : act.do === 'invite' ? (
          <Invite phone />
        ) : act.do === 'my data' ? (
          <MyData />
        ) : act.do === 'dollars' ? (
          <Begin />
        ) : isKept(act) || act.do === 'help friend' || act.do === 'helped' || act.do === 'hand over' ? (
          <KeptSheet act={act} go={go} />
        ) : act.do === 'close account' ? (
          <Closing phone back={back} go={on} />
        ) : (
          <AccountForm act={act} phone back={back} go={on} />
        )}
        <div className="sh-end" />
      </div>
    );
  if (outside)
    return (
      <div className="sh-body you phone">
        <h2 className="y-name">Your account</h2>
        <Outside />
        <div className="sh-end" />
      </div>
    );
  return <Account go={go} at={at} />;
}
