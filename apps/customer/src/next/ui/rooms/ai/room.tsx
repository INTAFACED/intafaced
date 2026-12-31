import type { Connector } from '../../../plug/rooms/ai.ts';
import { useState, type ReactNode } from 'react';
import type { ScreenProps } from '../screen.ts';
import { useKnown, day, hour } from '../../columns/kit.tsx';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { AssistantInbox } from '../../../plug/person.ts';
import { Press } from '../../you/bits.tsx';
import { Proposal } from '../../you/your-ai.tsx';
import { Connect } from './connect.tsx';
import '../../lab/lab.css';
import './room.css';

export type Props = ScreenProps<Connector>;
type Layout = Props & { phone: boolean; pane: (label: string, children: ReactNode) => ReactNode };
const when = (at: string) => day(Date.parse(at)) + ' at ' + hour(Date.parse(at));
export function AssistantRoom(props: Layout) {
  const who = useKnown(props.plug.who);
  const inbox = useKnown(props.plug.person?.keys)?.assistant;
  if (!inbox || who?.as !== 'person')
    return (
      <>
        {props.pane(
          'Your AI',
          <div className="ai-body">
            <h2>It prepares. You decide.</h2>
            {who?.as === 'visitor' ? <Press press={props.door}>Sign in to connect</Press> : <p>Checking your connections…</p>}
          </div>,
        )}
      </>
    );
  return <Jobs {...props} key={inbox.owner} inbox={inbox} />;
}
function Jobs({ inbox, engine, pane, phone, at, to }: Layout & { inbox: AssistantInbox }) {
  const data = useLive(inbox.now);
  const now = useNow(1000);
  const [note, say] = useState('');
  if (data.is !== 'known' || !data.value.enabled)
    return (
      <>
        {pane(
          'Your AI',
          <div className="ai-body">
            {data.is === 'loading' ? 'Checking your connections…' : 'Your AI is unavailable. Check your keys and try again.'}
          </div>,
        )}
      </>
    );
  const jobs = data.value.jobs;
  const open = jobs.filter((j) => j.state === 'open' && Date.parse(j.until) > now);
  const selected = at ? open.find((j) => j.id === at) : open[0];
  async function end(id: string) {
    const r = await inbox.decide({ action: 'end', id });
    if (r.ok) to('');
    say(r.ok ? 'Disconnected. Open drafts are gone. Check active runs in Lab.' : 'No answer. Check your connection before trying again.');
  }
  return (
    <>
      {pane(
        'Review',
        <div className="ai-body">
          <header>
            {phone ? null : <h1>Your AI</h1>}
            <p>It prepares. Nothing moves without your approval.</p>
          </header>
          {selected ? (
            <section key={selected.id} className="ai-job">
              <div className="ai-tag">
                {selected.proposals.length ? 'For your review' : 'Connected'} · until {when(selected.until)}
              </div>
              {selected.proposals.length ? (
                selected.proposals.map((p) => (
                  <Proposal
                    engine={engine}
                    key={p.tool}
                    proposal={p}
                    job={selected}
                    inbox={inbox}
                    phone={phone}
                    canStart={data.value.canStart === true}
                  />
                ))
              ) : (
                <>
                  <h2>Give it an idea</h2>
                  <p>Ask your assistant to test a rule. You’ll see the exact trades, costs and limits here before anything starts.</p>
                  <blockquote>
                    Test the 20 and 50 EMA crossover on Bitcoin for 90 days. Start with $200, trade $50 at a time and stop at 2%.
                  </blockquote>
                </>
              )}
              <Press quiet small press={() => void end(selected.id)}>
                Disconnect and clear drafts
              </Press>
            </section>
          ) : at ? (
            <>
              <p>This job isn’t open. It may have ended or belong to another account.</p>
              <Press quiet press={() => to('')}>
                All my connections
              </Press>
            </>
          ) : (
            <Connect engine={engine} inbox={inbox} />
          )}
          {note ? <p role="status">{note}</p> : null}
        </div>,
      )}
      {pane(
        'Activity',
        <div className="ai-body">
          <h2>What it did</h2>
          {jobs.length ? (
            jobs.map((j) => (
              <div className="ai-log" key={j.id}>
                {open.includes(j) ? (
                  <button type="button" onClick={() => to(j.id)}>
                    <strong>{j.reviewedTest ? 'Run reviewed' : j.proposals.length ? 'Drafts ready' : 'Connected'}</strong>
                    <span>{engine.matching(j.pairing)}</span>
                    {[...j.proposals].reverse().map((p) => (
                      <span key={p.tool}>
                        {p.tool === 'test' ? p.market + ' test' : p.tool === 'prepare_run' ? 'Run proposed' : 'Payment prepared'}
                      </span>
                    ))}
                    <small>Until {when(j.until)}</small>
                  </button>
                ) : (
                  <span>
                    {j.state === 'locked' ? 'Locked' : j.state === 'ended' ? 'Disconnected' : 'Expired'} · {engine.matching(j.pairing)}
                  </span>
                )}
              </div>
            ))
          ) : (
            <p>
              Nothing yet. A connection lasts for one job. Your assistant can prepare an idea, a run and a payment. It can’t sign or spend.
            </p>
          )}
          {selected ? (
            <details>
              <summary>Connect another assistant</summary>
              <Connect engine={engine} inbox={inbox} />
            </details>
          ) : null}
        </div>,
      )}
    </>
  );
}
