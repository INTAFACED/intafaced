/**
 * The account on the Mac. First the sentence that says who gets in, with the picture of how far a stranger would come; under it the ways in, the devices
 * and the way out of trouble. Beside it stands what happened while they were away; a change to the account takes that place while it is made.
 */
import { useContext, type JSX } from 'react';
import { chosenName } from '../../base/named.ts';
import { InShop } from '../../speech/in-shop.tsx';
import { useSpeech } from '../../speech/speech.ts';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { Guard } from '../columns/guard.tsx';
import type { Act } from '../columns/trail.ts';
import { Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { Stage, type RoomProps } from '../glass/stage.tsx';
import { Begin } from './begin.tsx';
import { Mark } from './bits.tsx';
import { Closing } from './closing.tsx';
import { AccountForm } from './form.tsx';
import { Friend, HandOver, Helping, IfOpen, isKept, KeptRoom, State } from './kept/index.tsx';
import { Letter, Letters } from './letters.tsx';
import { MyData } from './my-data.tsx';
import { Invite } from './invite.tsx';
import { News } from './news.tsx';
import { Acting, In, Keys, Log, Others, Outside, Safe, Stranger, Trouble, useOutside, Way, Ways, You } from './parts.tsx';
import { WhatIsLeft } from './left.tsx';
import { Telling } from './telling.tsx';
import { fromTill, midway, titleOfAct } from './words.ts';
import './mark.css';
import './you.css';

/** What the shop is called. Whoever came for it from the till goes on selling there, in the language of the till. */
function NameShop({ act, go, back }: { act: Act; go(act: Act): void; back(): void }): JSX.Element {
  const speech = useSpeech();
  return (
    <div className="y-act">
      <button type="button" className="y-back" onClick={back}>
        <Mark of="go" />
        {speech.say('Back to the till')}
      </button>
      <h2>{titleOfAct(act, null, speech)}</h2>
      <Guard>
        <AccountForm act={act} back={back} go={go} />
      </Guard>
    </div>
  );
}
export function AccountRoom({ trail, back, shut }: RoomProps): JSX.Element {
  const house = useContext(HouseIs),
    person = usePlug().person,
    called = chosenName(useKnown(person?.me)?.handle),
    standing = useKnown(person?.standing),
    broken = midway(standing),
    frozen = standing?.is === 'frozen',
    { outside, left } = useOutside(),
    last = trail.at(-1),
    act = last?.k === 'account' ? last.act : undefined,
    security = useKnown(act?.do === 'remove way in' ? person?.security : undefined),
    title = act ? titleOfAct(act, security) : 'What happened',
    go = (to: Act): void => house.open('home', 0, '', { k: 'account', act: to }),
    kept = useKnown(usePlug().protected?.here) === true && !outside && isKept(act);
  if (kept && act)
    return (
      <div className="you room kept">
        <Guard>
          <KeptRoom act={act} shut={shut} go={go} />
        </Guard>
      </div>
    );
  return (
    <>
      <div className={outside ? 'you room out' : 'you room'}>
        {/* In half a window all of this is one column that scrolls beside the form. */}
        <div className="y-left" data-rolls>
          <Pane className="y-hero" edge={20} label="How safe your account is">
            {outside ? (
              <Outside />
            ) : (
              <>
                <Safe go={go}>
                  <State go={go} />
                </Safe>
                <WhatIsLeft frozen={frozen} />
                {frozen ? null : <Stranger />}
              </>
            )}
          </Pane>
          {outside ? null : (
            <div className="y-side" data-rolls>
              <Pane className="y-ways" label="Sign-in methods">
                <Title>Sign-in methods</Title>
                <div className="list">
                  <Ways go={go} />
                </div>
              </Pane>
              <Pane className="y-log" label="Sign-ins and changes">
                <Title more={called ? <span className="dim">{called}</span> : null}>Sign-ins and changes</Title>
                <div className="list">
                  <Log />
                </div>
              </Pane>
              <Pane className="y-wrong-pane" label={broken ? 'One thing after another' : 'If something is wrong'}>
                <Title>{broken ? 'One thing after another' : 'If something is wrong'}</Title>
                <Trouble go={go} />
              </Pane>
            </div>
          )}
          {outside ? null : (
            <div className="y-side" data-rolls>
              <Pane className="y-in" label="Who is signed in">
                <Title more={<Others go={go} />}>Signed in now</Title>
                <div className="list">
                  <In go={go} />
                </div>
              </Pane>
              {person?.keys ? (
                <Pane className="y-acting" label="Who may act for you">
                  <Title more={<span className="dim">can’t take money out</span>}>Who may act for you</Title>
                  <div className="list">
                    <button type="button" className="press quiet small" onClick={() => go({ do: 'keys' })}>
                      Keys and your AI
                    </button>
                    <Acting go={go} />
                  </div>
                </Pane>
              ) : null}
              <Pane className="y-you" label="You">
                <Title>You</Title>
                <div className="list">
                  <You go={go} apart />
                </div>
              </Pane>
            </div>
          )}
        </div>
        {/* What a change ended with stays, also when it signed this device out: that is where they read it. */}
        {outside && !(act && left) ? null : (
          <Pane className="y-hand" edge={20} label={title}>
            {act && fromTill(act) ? (
              <InShop is>
                <NameShop act={act} go={go} back={() => house.leave?.({ room: 'more', part: 'till' })} />
              </InShop>
            ) : act ? (
              <div className="y-act" key={JSON.stringify(act)}>
                <button type="button" className="y-back" onClick={shut}>
                  <Mark of="go" />
                  What happened
                </button>
                <h2>{title}</h2>
                <Guard>
                  {act.do === 'way' ? (
                    <Way id={act.id ?? ''} go={go} back={shut} />
                  ) : act.do === 'keys' ? (
                    <Keys go={go} />
                  ) : act.do === 'telling' ? (
                    <Telling />
                  ) : act.do === 'letters' ? (
                    <Letters go={go} />
                  ) : act.do === 'letter' ? (
                    <Letter id={act.id ?? ''} go={go} />
                  ) : act.do === 'invite' ? (
                    <Invite phone={false} />
                  ) : act.do === 'my data' ? (
                    <MyData />
                  ) : act.do === 'dollars' ? (
                    <Begin />
                  ) : isKept(act) ? (
                    // Once it is open the whole room is its own.
                    <IfOpen>{null}</IfOpen>
                  ) : act.do === 'help friend' ? (
                    <IfOpen>
                      <Friend id={act.id} phone={false} />
                    </IfOpen>
                  ) : act.do === 'hand over' ? (
                    <IfOpen>
                      <HandOver id={act.id} phone={false} go={go} />
                    </IfOpen>
                  ) : act.do === 'helped' ? (
                    <IfOpen>
                      <Helping id={act.id} phone={false} go={go} />
                    </IfOpen>
                  ) : act.do === 'close account' ? (
                    <Closing back={shut} go={go} />
                  ) : (
                    <AccountForm act={act} back={shut} go={go} />
                  )}
                </Guard>
              </div>
            ) : (
              <>
                <Title>What happened</Title>
                <Guard>
                  <News open={(page) => house.open('home', 0, '', page)} />
                </Guard>
              </>
            )}
          </Pane>
        )}
      </div>
      {last && last.k !== 'account' ? <Stage trail={trail} back={back} shut={shut} /> : null}
    </>
  );
}
