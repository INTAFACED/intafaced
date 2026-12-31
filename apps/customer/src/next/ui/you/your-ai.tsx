import { sentence } from '../../base/assistant-sentence.ts';
import { useState, type JSX } from 'react';
import { utcDay as utc } from '../../../shared/time.ts';
import type { AssistantInbox, AssistantJob, AssistantProposal } from '../../plug/person.ts';
import type { LabPart, LabDraft, LabLoser } from '../../plug/lab.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { abs, neg } from '../../base/dec.ts';
import { pct } from '../lab/words.ts';
import { ReviewRun, CheckRecipient } from './assistant-review.tsx';
import { cash, day, hour, useKnown, usePlug } from '../columns/kit.tsx';
import { Press } from './bits.tsx';

const when = (iso: string) => day(Date.parse(iso)) + ' at ' + hour(Date.parse(iso));
const refusal = {
  unavailable: 'Couldn’t confirm that change. Check the list before trying again.',
  expired: 'Choose a new end time and pair again.',
  changed: 'That job already has different instructions. Start a new job.',
  limit: 'You’ve reached the daily pairing limit. Try again tomorrow.',
  invalid: 'Check the public code from your assistant.',
  wrong_order: 'Prepare the test first.',
};
type Test = Extract<AssistantProposal, { tool: 'test' }>;
export { sentence };
function TestResult({ lab, id, final }: { lab: LabPart; id: string; final?: (id: string) => void }) {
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
      <p className="y-say">
        {r.trades} trades · {cash(r.net)} after costs · largest fall {pct(neg(abs(r.fallPercent)), 1, false)}
      </p>
      <details className="y-say">
        <summary>Exact figures</summary>
        {r.net} dollars after costs · largest fall {r.fallPercent}%
      </details>
      <p className="y-say">{r.trust?.says ?? t.notAPromise}</p>
      {final ? (
        <Press quiet press={() => final(id)}>
          {t.step === '1m' ? 'Open the last day once' : 'Open the last 27 days once'}
        </Press>
      ) : null}
    </div>
  );
}
type JobView = { job: AssistantJob; inbox: AssistantInbox; canStart: boolean };
function TestIdea({ lab, idea, view }: { lab: LabPart; idea: Test; view: JobView }) {
  const limits = view.job.proposals.find((p) => p.tool === 'prepare_run');
  const [draft, setDraft] = useState<LabDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loses, setLoses] = useState<readonly LabLoser[]>([]);
  const [confirmFinal, setConfirmFinal] = useState(false);
  const [localFirst, setFirst] = useState('');
  const [localLast, setLast] = useState('');
  const first = view.job.checked?.[0]?.testId ?? view.job.results?.[0]?.testId ?? view.job.reviewedTest ?? localFirst;
  const last = view.job.checked?.[1]?.testId ?? view.job.results?.[1]?.testId ?? localLast;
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
    const r = await lab.read({ current: true, text: sentence(idea), by: 'words', settings: {} });
    if (!r.ok) return setError(r.words);
    const d = r.value;
    if (
      d.cannot ||
      d.assumed.length ||
      d.coin !== idea.market ||
      d.step !== idea.interval ||
      !d.isMoneyNamed ||
      d.money !== idea.money ||
      d.part !== null ||
      !d.rates ||
      d.rates.app === null ||
      d.rates.spread === null ||
      d.from === null ||
      d.from > d.until - days
    )
      return setError(d.cannot ?? 'Lab couldn’t match the exact idea and the requested dates. Open Lab to review it.');
    setDraft(d);
  }
  async function begin(d: LabDraft) {
    const r = await lab.confirm(d.id, {
      days: { from: d.until - days, until: d.until },
      ...(loses.length ? { givesUp: loses.map((one) => one.id) } : {}),
    });
    if (r.ok) setFirst(r.value.test);
    else {
      setLoses(r.loses ?? []);
      setError(r.words);
    }
  }
  async function finish(id: string) {
    const r = await lab.final(id);
    if (r.ok) setLast(r.value.test);
    else setError(r.words);
  }
  return (
    <div className="y-form">
      <p className="y-say">{sentence(idea)}</p>
      {first ? (
        <>
          <TestResult lab={lab} id={first} {...(last || busy ? {} : { final: () => setConfirmFinal(true) })} />
          {confirmFinal && !last ? (
            <>
              <p className="y-say">This uses the one remaining check for these dates. You can’t close them again.</p>
              <Press off={busy} press={() => void step(() => finish(first))}>
                Confirm final check
              </Press>
            </>
          ) : null}
          {last ? <TestResult lab={lab} id={last} /> : null}
          {limits && view.canStart ? <ReviewRun key={first + last} {...view} lab={lab} idea={idea} limits={limits} testId={first} /> : null}
        </>
      ) : draft ? (
        <>
          <p className="y-lead">{draft.says.join(' ')}</p>
          <p className="y-say">
            {utc(draft.until - days)} through {utc(draft.until - 1)} UTC ·{' '}
            {idea.days === 2 ? 'The last day stays closed until you ask.' : '27 days stay closed until you ask.'}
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
          {loses.length ? (
            <p role="alert" className="y-wrong">
              These dates will permanently use the final check for {loses.map((one) => one.name).join(', ')}.
            </p>
          ) : null}
          <Press off={busy} press={() => void step(() => begin(draft))}>
            {loses.length ? 'Give up those checks and test these dates' : idea.days === 2 ? 'Test the first day' : 'Test the first 63 days'}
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
function Proposal({ proposal: p, ...view }: { proposal: AssistantProposal } & JobView) {
  const { lab } = usePlug();
  if (p.tool === 'test')
    return lab ? <TestIdea lab={lab} idea={p} view={view} /> : <p className="y-say">{sentence(p)} Lab is unavailable.</p>;
  if (p.tool === 'prepare_payment') return <CheckRecipient proposal={p} />;
  if (view.canStart) return null;
  return (
    <p className="y-say">
      Draft only · up to ${p.maxOpen} open, {p.maxLeverage}× leverage, {p.ordersPerMinute} orders a minute. Loss limits ${p.dailyLoss} a day
      and ${p.totalLoss} overall. Ends {when(p.until)}. No run started here.
    </p>
  );
}
function Inbox({ inbox }: { inbox: AssistantInbox }) {
  const now = useNow(1000);
  const list = useLive(inbox.now);
  const [code, setCode] = useState('');
  const [hours, setHours] = useState(1);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [review, setReview] = useState('');
  const valid = /^[A-Za-z0-9_-]{43}$/.test(code);
  if (list.is !== 'known')
    return (
      <p className="y-say">
        {list.is === 'loading' ? 'Reading your AI connections…' : 'Can’t check your AI connections. Try again shortly.'}
      </p>
    );
  if (!list.value.enabled) return null;
  const canStart = list.value.canStart === true;
  const open = list.value.jobs.filter((j) => j.state === 'open' && Date.parse(j.until) > now);
  async function decide(job?: AssistantJob) {
    if (busy) return;
    setBusy(true);
    setNote('');
    const r = await inbox.decide(job ? { action: 'end', id: job.id } : { action: 'pair', pairing: code, until: review });
    setBusy(false);
    if (!r.ok) return setNote(refusal[r.reason]);
    if (!job) {
      setCode('');
      setReview('');
    }
    setNote(
      job
        ? 'Disconnected. Open drafts are gone. Check active runs in Lab.'
        : 'Connected for one job. Ask your assistant to prepare the idea.',
    );
  }
  return (
    <section className="y-form" aria-label="Your AI">
      <strong>Your AI</strong>
      <p className="y-say">One idea, one run proposal and one payment draft. It can read only this job. It can’t trade, sign or spend.</p>
      {open.map((job) => (
        <section className="y-form" key={job.id}>
          <p className="y-lead">
            Connected · {job.pairing.slice(0, 6)}…{job.pairing.slice(-6)} · until {when(job.until)}
          </p>
          {job.proposals.length ? (
            job.proposals.map((p) => <Proposal key={p.tool} proposal={p} job={job} inbox={inbox} canStart={canStart} />)
          ) : (
            <p className="y-say">Waiting for a draft.</p>
          )}
          <Press small quiet off={busy} press={() => void decide(job)}>
            Disconnect and clear drafts
          </Press>
        </section>
      ))}
      {review ? (
        <>
          <p className="y-lead">Pair until {when(review)}?</p>
          <p className="y-say">Check the public code matches the connector you started.</p>
          <code style={{ overflowWrap: 'anywhere' }}>{code}</code>
          <Press off={busy || Date.parse(review) <= now} press={() => void decide()}>
            Pair for one job
          </Press>
          <Press quiet off={busy} press={() => setReview('')}>
            Back
          </Press>
        </>
      ) : (
        <>
          <label className="y-field">
            <span>Public code</span>
            <input
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.currentTarget.value.trim())}
              placeholder="From the access tool"
            />
          </label>
          {code && !valid ? <p className="y-wrong">Use the 43 characters from your connector. Never enter a wallet or API key.</p> : null}
          <label className="y-field">
            <span>Allow for</span>
            <select value={hours} onChange={(e) => setHours(Number(e.currentTarget.value))}>
              <option value={1}>1 hour</option>
              <option value={4}>4 hours</option>
              <option value={24}>24 hours</option>
            </select>
          </label>
          <Press quiet off={!valid || busy} press={() => setReview(new Date(Date.now() + hours * 3_600_000).toISOString())}>
            Review connection
          </Press>
        </>
      )}
      {note ? (
        <p role="status" className="y-say">
          {note}
        </p>
      ) : null}
    </section>
  );
}
export function YourAI(): JSX.Element | null {
  const keys = useKnown(usePlug().person?.keys);
  return keys?.assistant ? <Inbox key={keys.assistant.owner} inbox={keys.assistant} /> : null;
}
