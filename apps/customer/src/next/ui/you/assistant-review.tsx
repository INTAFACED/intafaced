import { useContext, useEffect, useRef, useState } from 'react';
import type { AssistantInbox, AssistantJob, AssistantProposal } from '../../plug/person.ts';
import type { LabPart } from '../../plug/lab.ts';
import type { AloneStarted } from '../../plug/alone.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { HouseIs, usePlug } from '../columns/kit.tsx';
import { membership } from '../../base/assistant-membership.ts';
import { Press } from './bits.tsx';

type Props = {
  job: AssistantJob;
  inbox: AssistantInbox;
  lab: LabPart;
  testId: string;
  idea: Extract<AssistantProposal, { tool: 'test' }>;
  limits: Extract<AssistantProposal, { tool: 'prepare_run' }>;
};

export function ReviewRun({ job, inbox, lab, testId, idea, limits }: Props) {
  const { alone } = usePlug();
  const now = useNow(1000);
  const test = useLive(lab.test(testId));
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<Extract<AloneStarted, { is: 'asks' }> | null>(null);
  const [message, setMessage] = useState('');
  const [started, setStarted] = useState(false);
  const [shown, show] = useState<AssistantJob['checked']>();
  const checks = shown ?? job.checked;
  const alerts = checks?.filter((c) => c.verdict !== 'nothing_against_it' || c.net.startsWith('-')) ?? [];
  const changed = !!shown && !!job.checked && JSON.stringify(shown) !== JSON.stringify(job.checked);
  if (!alone) return <p className="y-say">Running an idea is unavailable here.</p>;
  if (test.is !== 'known' || test.value.state.is !== 'done') return <p className="y-say">Finish the first test to review this run.</p>;
  const t = test.value;
  const ended = Date.parse(limits.until) <= now;
  const wrong = t.id !== testId || t.coin !== idea.market || t.step !== idea.interval || !t.asRun || t.asRun.open.length > 0 || t.madeUp;
  if (wrong) return <p className="y-wrong">This test can’t stand for the proposal. Review the original in Lab.</p>;
  if (started)
    return (
      <p role="status" className="y-say">
        Running with the limits you chose. Check positions and stop it in Lab.
      </p>
    );
  async function start() {
    if (!alone || busy || ended) return;
    setBusy(true);
    setMessage('Checking the job…');
    try {
      if (!shown || changed) {
        const preview = await inbox.decide({ action: 'check_run', id: job.id, testId });
        if (!preview.ok || preview.job?.id !== job.id || preview.job.checked?.[0]?.testId !== testId)
          return setMessage('Lab couldn’t confirm the current test, costs and trades. Check the results in Lab.');
        show(preview.job.checked);
        setWarning(null);
        return setMessage('');
      }
      const r = await inbox.decide({
        action: 'review_run',
        id: job.id,
        review: { idea, limits, testId, checks: shown },
        acknowledged: alerts.map((c) => c.testId),
      });
      if (!r.ok || r.job?.reviewedTest !== testId || r.job.id !== job.id) {
        show(undefined);
        setWarning(null);
        return setMessage('This job changed or ended. Check the proposal again.');
      }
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
          accepts: warning?.verdict ?? alerts.at(-1)?.verdict ?? null,
          bigger: warning?.big ?? false,
          limits: { open: limits.maxOpen, times: limits.maxLeverage, day: limits.dailyLoss, total: limits.totalLoss },
          assistant: { until: limits.until, ordersPerMinute: limits.ordersPerMinute },
        },
        () => setMessage('Check the request in your wallet.'),
      );
      setMessage('');
      if (answer.is === 'trades') setStarted(true);
      else if (answer.is === 'asks') setWarning(answer);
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
      {checks?.map((c) => (
        <p key={c.testId} role={alerts.includes(c) ? 'alert' : 'status'} className={alerts.includes(c) ? 'y-wrong' : 'y-say'}>
          {c.kind === 'try' ? 'First test' : 'Final check'} · {c.net} dollars after costs · {c.trades} trades · largest fall {c.fallPercent}
          %.
          {c.net.startsWith('-')
            ? ' This test lost money. We recommend leaving it off.'
            : alerts.includes(c)
              ? ' This result may not hold up.'
              : ''}
        </p>
      ))}
      {checks?.length === 1 ? <p className="y-say">Only the first period has been tested. The final days are still unchecked.</p> : null}
      {warning ? (
        <p role="alert" className="y-wrong">
          {warning.says}
        </p>
      ) : null}
      {ended ? (
        <p className="y-wrong">The end time has passed. Make a new proposal.</p>
      ) : (
        <Press off={busy} press={() => void start()}>
          {!shown || changed
            ? 'Review the test and limits'
            : warning || alerts.length
              ? 'I accept the warnings. Start this version'
              : 'Approve this version and start'}
        </Press>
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
  const { pay, more } = usePlug();
  const { leave } = useContext(HouseIs);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function check() {
    if (busy) return;
    setBusy(true);
    try {
      if (p.membership) {
        const part = await membership(more, p);
        if (!here.current) return;
        if (!part || !leave) return setNote('Couldn’t confirm these group terms. Check the original membership in Get paid. Nothing sent.');
        leave({ room: 'more', part });
        return;
      }
      if (!pay) return;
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
        Draft only · {p.amount} USDC to @{p.handle}{' '}
        {p.membership
          ? 'each ' + p.membership.every + ' for ' + p.membership.chat + ' membership, with ' + p.membership.freeDays + ' free days'
          : 'once'}
        . Nothing sent.
      </p>
      {p.membership || pay ? (
        <Press quiet off={busy} press={() => void check()}>
          {p.membership ? 'Review membership in Get paid' : 'Check the name in Pay'}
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
