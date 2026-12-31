import type { Connector } from '../../plug/rooms/ai.ts';
import { useState } from 'react';
import { utcDay as utc } from '../../../shared/time.ts';
import type { AssistantInbox, AssistantJob, AssistantProposal } from '../../plug/person.ts';
import type { LabPart, LabDraft } from '../../plug/lab.ts';
import { useLive } from '../../base/use-live.ts';
import { abs, neg } from '../../base/dec.ts';
import { pct } from '../lab/words.ts';
import { LabChart } from '../lab/chart.tsx';
import { ReviewRun, CheckRecipient } from './assistant-review.tsx';
import { cash, day, hour, usePlug } from '../columns/kit.tsx';
import { Press } from './bits.tsx';

const when = (iso: string) => day(Date.parse(iso)) + ' at ' + hour(Date.parse(iso));
type Test = Extract<AssistantProposal, { tool: 'test' }>;
function TestResult({
  lab,
  id,
  final,
  phone,
  view,
}: {
  view: JobView;
  phone: boolean;
  lab: LabPart;
  id: string;
  final?: (id: string) => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [refused, setRefused] = useState(false);
  const shared = view.job.results?.some((t) => t.testId === id);
  async function share() {
    setSharing(true);
    try {
      setRefused(!(await view.engine.share(view.inbox, view.job.id, id)));
    } catch {
      setRefused(true);
    } finally {
      setSharing(false);
    }
  }
  const data = useLive(lab.test(id));
  if (data.is !== 'known')
    return (
      <p className="y-say">{data.is === 'loading' ? 'Reading the test…' : 'The test result is unavailable. Check your ideas in Lab.'}</p>
    );
  const t = data.value;
  if (t.state.is === 'running') return <p className="y-say">Testing in Lab…</p>;
  if (t.state.is === 'failed') return <p className="y-wrong">{t.state.words}</p>;
  const r = t.state.result;
  return (
    <div className="y-form">
      <p className="y-lead">
        {t.kind === 'final' ? 'Final check' : 'First test'} · {utc(t.from)} through {utc(t.until - 1)} UTC
      </p>
      <div className="ai-total">
        <strong>{cash(r.net)}</strong> after costs
      </div>
      <div className="ai-curve">
        <LabChart result={r} coin={t.coin} from={t.from} until={t.until} phone={phone} />
      </div>
      <p className="y-say">
        {r.trades} trades · largest fall {pct(neg(abs(r.fallPercent)), 1, false)}
      </p>
      <details className="y-say">
        <summary>Exact figures</summary>
        {r.net} dollars after costs · largest fall {r.fallPercent}%
      </details>
      <p className="y-say">{r.trust?.says ?? t.notAPromise}</p>
      {shared ? (
        <p>Figures shared with this assistant.</p>
      ) : t.kind === 'final' && !view.job.results?.length ? (
        <p>Share the first test before the final check.</p>
      ) : (
        <Press quiet off={sharing} press={() => void share()}>
          Share these figures with my assistant
        </Press>
      )}
      {refused && !shared ? <p role="alert">Lab couldn’t verify this test for this job. No figures shared.</p> : null}
      {final ? (
        <Press quiet press={() => final(id)}>
          {view.job.proposals.some((p) => p.tool === 'test' && p.interval === '1m')
            ? 'Open the last day once'
            : 'Open the last 27 days once'}
        </Press>
      ) : null}
    </div>
  );
}
type JobView = { engine: Connector; phone: boolean; job: AssistantJob; inbox: AssistantInbox; canStart: boolean };
function TestIdea({ lab, idea, view }: { lab: LabPart; idea: Test; view: JobView }) {
  const limits = view.job.proposals.find((p) => p.tool === 'prepare_run');
  const [draft, setDraft] = useState<LabDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmFinal, setConfirmFinal] = useState(false);
  const [first, setFirst] = useState(view.job.results?.[0]?.testId ?? view.job.reviewedTest ?? '');
  const [last, setLast] = useState(view.job.results?.[1]?.testId ?? '');
  const days = idea.days * 86_400_000;
  async function step(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch {
      setError('No answer from Lab. Check your ideas there before trying again.');
    } finally {
      setBusy(false);
    }
  }
  async function read() {
    const r = await view.engine.read(lab, idea);
    if (!r.ok) return setError(r.words);
    setDraft(r.draft);
  }
  async function begin(d: LabDraft) {
    const accepted = await view.inbox.decide({ action: 'progress', id: view.job.id, stage: 'waiting_for_lab' });
    if (!accepted.ok) return setError('Check the connection before asking Lab.');
    const r = await lab.confirm(d.id, { days: { from: d.until - days, until: d.until } });
    await view.inbox.decide({ action: 'progress', id: view.job.id, stage: r.ok ? 'awaiting_share' : 'needs_owner' });
    if (r.ok) setFirst(r.value.test);
    else setError(r.words);
  }
  async function finish(id: string) {
    const r = await lab.final(id);
    if (r.ok) setLast(r.value.test);
    else setError(r.words);
  }
  return (
    <div className="y-form">
      <h2>
        {idea.market} · {idea.rule === 'ema_cross' ? 'EMA' : 'SMA'} {idea.fast} / {idea.slow}
      </h2>
      <p>{view.engine.sentence(idea)}</p>
      {first ? (
        <>
          <TestResult
            view={view}
            phone={view.phone}
            lab={lab}
            id={first}
            {...(last || busy ? {} : { final: () => setConfirmFinal(true) })}
          />
          {confirmFinal && !last ? (
            <>
              <p className="y-say">This uses the one remaining check for these dates. You can’t close them again.</p>
              <Press off={busy} press={() => void step(() => finish(first))}>
                Confirm final check
              </Press>
            </>
          ) : null}
          {last ? <TestResult view={view} phone={view.phone} lab={lab} id={last} /> : null}
          {view.job.stopped ? (
            <p>This run stopped. Check the reason in Lab.</p>
          ) : limits && view.canStart ? (
            <ReviewRun {...view} lab={lab} idea={idea} limits={limits} testId={first} />
          ) : null}
        </>
      ) : draft ? (
        <>
          <p className="y-lead">{draft.says.join(' ')}</p>
          <p className="y-say">
            {utc(draft.until - days)} through {utc(draft.until - 1)} UTC ·{' '}
            {idea.interval === '1m' ? 'The last day stays closed until you ask.' : '27 days stay closed until you ask.'}
          </p>
          {draft.rates ? (
            <p className="y-say">
              In basis points · venue fee {draft.rates.fee}, app fee {draft.rates.app ?? 'unknown'}, spread{' '}
              {draft.rates.spread ?? 'unknown'}, slippage {draft.rates.slips}. Delay {draft.rates.lateMs} ms.
            </p>
          ) : null}
          {draft.notes.map((n, i) => (
            <p key={i} className="y-say">
              {n.why}
            </p>
          ))}
          <Press off={busy} press={() => void step(() => begin(draft))}>
            {idea.interval === '1m' ? 'Test the first day' : 'Test the first 63 days'}
          </Press>
        </>
      ) : (
        <Press quiet off={busy} press={() => void step(read)}>
          Read the idea in Lab
        </Press>
      )}
      {busy ? (
        <p role="status" className="y-say">
          Asking Lab…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="y-wrong">
          {error}
        </p>
      ) : null}
    </div>
  );
}
export function Proposal({ proposal: p, ...view }: { proposal: AssistantProposal } & JobView) {
  const { lab } = usePlug();
  if (p.tool === 'test')
    return lab ? <TestIdea lab={lab} idea={p} view={view} /> : <p className="y-say">{view.engine.sentence(p)} Lab is unavailable.</p>;
  if (p.tool === 'prepare_payment') return <CheckRecipient proposal={p} />;
  if (view.canStart) return null;
  return (
    <p className="y-say">
      Draft only · up to ${p.maxOpen} open, {p.maxLeverage}× leverage, {p.ordersPerMinute} orders a minute. Loss limits ${p.dailyLoss} a day
      and ${p.totalLoss} overall. Ends {when(p.until)}. No run started here.
    </p>
  );
}
