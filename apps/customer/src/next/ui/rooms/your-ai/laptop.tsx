/** Your AI on the laptop: its idea with the days it was tested on, and beside it what it asks for, what it may do and what came before. */
import { useState, type JSX } from 'react';
import type { Connector } from '../../../plug/rooms/ai.ts';
import { Hold } from '../../glass/hold.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import { Limits } from '../../lab/alone/parts.tsx';
import type { ScreenProps } from '../screen.ts';
import { AsksToPay, AsksToRun, CantStart, type HoldTo } from './ask.tsx';
import { Connect, Unwanted, type Refused } from './connect.tsx';
import { Example } from './first.tsx';
import { Idea, useTests } from './idea.tsx';
import {
  Accounts,
  May,
  NEW,
  Others,
  Outside,
  Runs,
  Stops,
  Tell,
  Why,
  othersOf,
  said,
  useRoom,
  useSignedIn,
  whatOf,
  type Room,
} from './room.tsx';
import { isOn } from './state.ts';
import '../../lab/lab.css';
import '../../lab/alone/alone.css';
import './your-ai.css';

const hold: HoldTo = ({ off, go, words }) => (
  <Hold off={off} go={go}>
    {words}
  </Hold>
);
/** What they could ask it, beside the way in. */
const Could = (): JSX.Element => (
  <Pane className="ai-could" label="What you could ask it">
    <Title>What you could ask it</Title>
    <Example />
  </Pane>
);
export function YourAI(props: ScreenProps<Connector>): JSX.Element {
  const signedIn = useSignedIn(props.plug);
  return signedIn === false ? (
    <div className="ai first">
      <Pane className="ai-main" label="Your AI">
        <Outside door={props.door} />
      </Pane>
      <Could />
    </div>
  ) : (
    <Yours {...props} />
  );
}
function Yours({ plug, engine, at, to }: ScreenProps<Connector>): JSX.Element {
  const room = useRoom(plug, at),
    [refused, refuse] = useState<Refused | null>(null),
    { inbox, job } = room,
    words = said(room);
  if (words || !inbox)
    return (
      <div className="ai first">
        <Pane className="ai-main" label="Your AI">
          <Accounts room={room} />
          <h2 className="ai-says">Let your AI find the idea. You decide if it trades.</h2>
          <Why />
          <p className="rk-note" role="status">
            {words}
          </p>
        </Pane>
        <Could />
      </div>
    );
  if (!job)
    return (
      <div className="ai first">
        <Pane className="ai-main" label="Your AI">
          <Accounts room={room} />
          <h2 className="ai-says">{at === NEW ? 'Connect another one' : 'Let your AI find the idea. You decide if it trades.'}</h2>
          <Connect inbox={inbox} engine={engine} refuse={refuse} done={() => to('')} />
          {at === NEW ? null : <Why />}
        </Pane>
        <Could />
        {othersOf(room).length ? (
          <Pane className="ai-before" label="Before">
            <Title>Before</Title>
            <Others room={room} to={to} />
          </Pane>
        ) : null}
      </div>
    );
  return <Job key={job.id} plug={plug} engine={engine} to={to} room={room} inbox={inbox} job={job} refused={refused} />;
}
type Props = Pick<ScreenProps<Connector>, 'plug' | 'engine' | 'to'> & {
  room: Room;
  inbox: NonNullable<Room['inbox']>;
  job: NonNullable<Room['job']>;
  refused: Refused | null;
};
function Job({ plug, engine, to, room, inbox, job, refused }: Props): JSX.Element {
  const { lab, alone } = plug,
    tests = useTests(job),
    { idea, limits, payment, asks, shut, again, refused: turnedDown } = whatOf(room, job, tests.first);
  return (
    <div className={idea ? 'ai' : 'ai calm'}>
      <Pane className="ai-main" label={idea ? 'Its idea' : 'What to tell it'}>
        <Unwanted job={job} refused={refused} now={room.now} />
        <Accounts room={room} />
        {lab ? <Runs room={room} job={job} lab={lab} phone={false} /> : null}
        {idea && lab ? (
          <Idea engine={engine} inbox={inbox} job={job} lab={lab} run={room.run} phone={false} idea={idea} tests={tests} />
        ) : idea ? (
          <p className="rk-note">The Lab can’t be reached right now, so its idea can’t be tested.</p>
        ) : (
          <Tell paying={!!payment} on={isOn(job, room.now)} runs={!!room.entry} />
        )}
      </Pane>
      <div className="ai-side">
        {room.entry ? (
          <Pane label="What it may lose">
            <Title>{room.entry.state === 'over' ? 'What it was allowed to lose' : 'What it may lose'}</Title>
            <div className="ai-pad">
              <Limits run={room.entry} />
              <Stops alone={room.alone} entry={room.entry} />
            </div>
          </Pane>
        ) : null}
        {idea && limits && asks && lab && alone ? (
          <Pane className="ai-asks" label="It asks to trade by itself">
            <Title>It asks to trade by itself</Title>
            <div className="ai-pad">
              <AsksToRun
                {...{ job, inbox, lab, alone, idea, limits, again, hold }}
                refused={turnedDown}
                stands={!!room.entry}
                testId={tests.first}
                key={`${tests.first} ${tests.last}`}
              />
            </div>
          </Pane>
        ) : null}
        {idea && limits && shut ? (
          <Pane label="It asks to trade by itself">
            <Title>It asks to trade by itself</Title>
            <div className="ai-pad">
              <CantStart idea={idea} limits={limits} unread={room.canStart} />
            </div>
          </Pane>
        ) : null}
        {payment ? (
          <Pane className="ai-asks" label="It asks you to pay">
            <Title>It asks you to pay</Title>
            <div className="ai-pad">
              <AsksToPay job={job} engine={engine} inbox={inbox} of={payment} />
            </div>
          </Pane>
        ) : null}
        <Pane label="What it may do">
          <Title>What it may do</Title>
          <div className="ai-pad">
            <May inbox={inbox} job={job} room={room} />
          </div>
        </Pane>
        <Pane label="Your others">
          <Title>{othersOf(room).length ? 'Your others' : 'Another one'}</Title>
          <Others room={room} to={to} />
          <div className="ai-pad">
            <button type="button" className="press quiet" onClick={() => to(NEW)}>
              Connect another one
            </button>
          </div>
        </Pane>
      </div>
    </div>
  );
}
