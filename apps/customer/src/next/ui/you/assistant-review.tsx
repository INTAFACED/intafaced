import { useState } from 'react';
import type { AssistantInbox, AssistantJob, AssistantProposal } from '../../plug/person.ts';
import type { LabPart } from '../../plug/lab.ts';
import type { AloneStarted } from '../../plug/alone.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { Hold } from '../glass/hold.tsx';
import { Press } from './bits.tsx';

type Props = {
  phone: boolean;
  job: AssistantJob;
  inbox: AssistantInbox;
  lab: LabPart;
  testId: string;
  idea: Extract<AssistantProposal, { tool: 'test' }>;
  limits: Extract<AssistantProposal, { tool: 'prepare_run' }>;
};

export function ReviewRun({ job, inbox, lab, testId, idea, limits, phone }: Props) {
  const { alone } = usePlug();
  const run = useKnown(alone?.runs)?.find((r) => r.id === job.id);
  const now = useNow(1000);
  const test = useLive(lab.test(testId));
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<Extract<AloneStarted, { is: 'asks' }> | null>(null);
  const [message, setMessage] = useState('');
  const [started, setStarted] = useState(false);
  if (!alone) return <p className="y-say">Running an idea is unavailable here.</p>;
  if (test.is !== 'known' || test.value.state.is !== 'done') return <p className="y-say">Finish the first test to review this run.</p>;
  const t = test.value;
  const ended = Date.parse(limits.until) <= now;
  const wrong = t.id !== testId || t.coin !== idea.market || t.step !== idea.interval || !t.asRun || t.asRun.open.length > 0 || t.madeUp;
  if (wrong) return <p className="y-wrong">This test can’t stand for the proposal. Review the original in Lab.</p>;
  if (run?.state === 'over') return <p role="status">The run ended. Check remaining positions and orders in Lab.</p>;
  if (started || run?.state === 'running' || job.ownerSawStart)
    return (
      <p role="status" className="y-say">
        This version started. Check its current state and stop it in Lab.
      </p>
    );
  async function start() {
    if (!alone || busy || ended) return;
    setBusy(true);
    setMessage('Checking the job…');
    try {
      const r = await inbox.decide({ action: 'review_run', id: job.id, review: { idea, limits, testId } });
      if (!r.ok || r.job?.reviewedTest !== testId || r.job.id !== job.id)
        return setMessage('This job changed or ended. Check the proposal again.');
      const answer = await alone.start(
        {
          id: job.id,
          test: testId,
          name: t.name,
          coin: idea.market,
          candleMs: idea.interval === '1m' ? 60_000 : 3_600_000,
          money: idea.money,
          each: idea.order,
          stop: idea.stopPercent,
          named: [],
          accepts: warning?.verdict ?? null,
          bigger: warning?.big ?? false,
          limits: { open: limits.maxOpen, times: limits.maxLeverage, day: limits.dailyLoss, total: limits.totalLoss },
          assistant: { until: limits.until, ordersPerMinute: limits.ordersPerMinute },
        },
        () => setMessage('Check the request in your wallet.'),
      );
      setMessage('');
      if (answer.is === 'trades') {
        setStarted(true);
        await inbox.decide({ action: 'progress', id: job.id, stage: 'owner_saw_start' });
      } else if (answer.is === 'asks') setWarning(answer);
      else setMessage(answer.words);
    } catch {
      setMessage('No confirmed answer. Check your runs in Lab before trying again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="y-form">
      <p className="y-lead">Run this version with ${idea.money} from your trading balance?</p>
      <p className="y-say">First test · {t.name}</p>
      {t.says.map((line, index) => (
        <p className="y-say" key={index}>
          {line}
        </p>
      ))}
      <p className="y-say">
        ${idea.order} a trade · ${limits.maxOpen} open · up to {limits.maxLeverage}× · {limits.ordersPerMinute} orders a minute. Stop at{' '}
        {idea.stopPercent}%.
      </p>
      <p className="y-say">
        Stop after losing ${limits.dailyLoss} in a day or ${limits.totalLoss} overall. Your own daily limit still holds. Losses can exceed a
        stop.
      </p>
      <p className="y-say">
        Stop opening trades and start closing positions at <time dateTime={limits.until}>{limits.until}</time>. Disconnecting ends drafts.
        Use Stop everything to stop trading.
      </p>
      {warning ? (
        <p role="alert" className="y-wrong">
          {warning.says}
        </p>
      ) : null}
      {ended ? (
        <p className="y-wrong">The end time has passed. Make a new proposal.</p>
      ) : (
        <Hold off={busy} thumb={phone} go={() => void start()}>
          {warning ? 'Hold to accept and start' : 'Hold to start this version'}
        </Hold>
      )}
      {message ? (
        <p role="status" className="y-say">
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function CheckRecipient({ proposal: p }: { proposal: Extract<AssistantProposal, { tool: 'prepare_payment' }> }) {
  const { pay } = usePlug();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function check() {
    if (!pay || busy) return;
    setBusy(true);
    try {
      const found = await pay.find(p.handle);
      if (
        !found ||
        'refused' in found ||
        found.other ||
        found.was ||
        found.noWallet ||
        found.handle.toLowerCase() !== p.handle.toLowerCase()
      )
        return setNote('Couldn’t confirm this name and wallet. Check the recipient in Pay.');
      setNote('Pay found @' + found.handle + '. Check the name again before you pay.');
    } catch {
      setNote('Pay is unavailable. Try again later.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="y-form">
      <p className="y-say">
        Draft only · {p.amount} USDC to @{p.handle} once. Nothing sent.
      </p>
      {pay ? (
        <Press quiet off={busy} press={() => void check()}>
          Check the name in Pay
        </Press>
      ) : null}
      {note ? (
        <p className="y-say" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
