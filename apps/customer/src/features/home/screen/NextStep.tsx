import type { ReactNode } from 'react';
import { Icon, Key, Row, Rows, Skel, type IconName, OnlyOn } from '@intafaced/ui/app';
import { WORK_LIST_CAP_UNSET, type WorkItemKind } from '@intafaced/contracts/home-work-items';
import { commandCopy } from './command-copy';
import { homeCopy } from './copy';
import { StepCard } from './StepCard';
import { STEP_HINT, STEP_TITLE } from './GetStarted';
import { SEVERITY, WorkDetail, workTitleOf } from './WorkList';
import { HOME_CONFIG_UNWIRED, type WorkList } from './work-list';
import { BackupCard, type useBackupReminder } from './BackupReminder';
import { HomeInbox, type useLatestNotice } from './HomeInbox';
import { nextStep, type Step, type StepId } from './started';

const WORK_ICON = {
  verification: 'shield',
  new_device: 'phone',
  margin_health: 'alert',
  loan_payment_due: 'calendar',
  card_frozen: 'freeze',
  payout_waiting: 'clock',
  margin_use: 'alert',
} as const satisfies Record<WorkItemKind, IconName>;
const STEP_ICON = {
  register: 'account',
  secure: 'key',
  deposit: 'deposit',
  trade: 'trade',
  alert: 'bell',
} as const satisfies Record<StepId, IconName>;

type NextReads = {
  work: WorkList | null;
  retry: () => void;
  hidden: boolean;
  backup: ReturnType<typeof useBackupReminder>;
  notice: ReturnType<typeof useLatestNotice>;
  steps: readonly Step[];
  onAll: () => void;
  connect: ReactNode;
};

function useWorkCard({ work, retry, hidden, onAll }: NextReads): ReactNode {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  if (!work || work.state === 'loading') return null;
  const unset = work.state === 'refused' && (work.code === WORK_LIST_CAP_UNSET || work.code === HOME_CONFIG_UNWIRED);
  const first = work.state === 'ready' ? work.items[0] : undefined;
  if (work.state === 'ready' && first) {
    const count = work.items.length + work.more;
    const detail = first.dueAt || first.ratio || first.amount || first.reasonCode;
    return (
      <StepCard
        testId="home-needs"
        icon={WORK_ICON[first.kind]}
        title={t(workTitleOf(first))}
        sub={detail ? <WorkDetail item={first} hidden={hidden} /> : t(SEVERITY[first.severity].label)}
        end={
          count > 1 ? (
            <Key variant="grey" onClick={onAll}>
              {command.t('See all {count}', { count: String(count) })}
            </Key>
          ) : (
            <Key variant="grey" href={first.link}>
              {command.t('Open')}
            </Key>
          )
        }
      />
    );
  }
  const failed = work.state === 'refused' ? !unset : work.missing.some((entry) => entry.state === 'failed');
  return failed ? (
    <StepCard
      testId="home-needs-unread"
      icon="alert"
      title={command.t('Needs you unread')}
      end={
        <Key variant="grey" onClick={retry}>
          {command.t('Try again')}
        </Key>
      }
    />
  ) : null;
}

export function NextStep({ part = 'all', ...reads }: NextReads & { part?: 'all' | 'waiting' | 'start' }) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { work, backup, notice, steps, connect } = reads;
  const needs = useWorkCard(reads);
  const next = nextStep(steps);
  const step = next?.status === 'todo' ? next : undefined;
  const reading =
    work?.state === 'loading' || backup.state === 'reading' || notice.reading || steps.some((entry) => entry.status === 'checking');
  const waiting = needs ?? (!reading && backup.state === 'due' ? <BackupCard backup={backup} /> : null);
  const start =
    waiting !== null ? null : reading ? (
      <Skel rows={1} label={command.t('Your next step')} />
    ) : notice.latest ? (
      <HomeInbox notice={notice} />
    ) : step ? (
      <StepCard
        testId="home-step"
        icon={STEP_ICON[step.id]}
        title={t(STEP_TITLE[step.id])}
        sub={t(STEP_HINT[step.id])}
        end={
          <Key variant="grey" href={step.href}>
            {command.t('Step go')}
          </Key>
        }
      />
    ) : null;
  const card = part === 'waiting' ? waiting : part === 'start' ? start : (waiting ?? start);
  return (
    <>
      {connect && part !== 'waiting' ? (
        <section className="app-panel" data-testid="home-connect" aria-label={command.t('Connect your wallet')}>
          {connect}
        </section>
      ) : null}
      {card ? (
        <section
          className={part === 'waiting' ? 'portfolio-next' : 'app-panel'}
          data-testid="home-next"
          aria-label={command.t('Your next step')}
        >
          {card}
        </section>
      ) : null}
    </>
  );
}

export function NextSteps(reads: NextReads & { busiest: string | null; desk: string | null; started?: boolean }) {
  const { t } = commandCopy.useCopy();
  const home = homeCopy.useCopy();
  const { backup, steps, busiest, desk, connect, started = false } = reads;
  const needs = useWorkCard(reads);
  const next = started ? undefined : nextStep(steps);
  const step = next?.status === 'todo' ? next : undefined;
  const rows = [
    needs,
    connect,
    step?.id === 'trade' && desk !== null ? (
      <Row
        size="card"
        href={desk}
        lead={<Icon name="trade" small />}
        name={t('Your first trade')}
        sub={
          <>
            {busiest ? (
              <OnlyOn on="desktop">
                <span>{t('Moving most {market}', { market: busiest })} </span>
              </OnlyOn>
            ) : null}
            {t('First trade line')}
          </>
        }
        trailing={
          <span className="app-door">
            {t('Open the desk')}
            <Icon name="chev" small />
          </span>
        }
      />
    ) : step && step.id !== 'trade' ? (
      <Row
        size="card"
        href={step.href}
        lead={<Icon name={STEP_ICON[step.id]} small />}
        name={home.t(STEP_TITLE[step.id])}
        sub={home.t(STEP_HINT[step.id])}
        trailing={
          <span className="app-door">
            {t('Step go')}
            <Icon name="chev" small />
          </span>
        }
      />
    ) : null,
    backup.state === 'due' ? (
      <BackupCard backup={backup} />
    ) : backup.wallet ? (
      <Row size="card" lead={<Icon name="shield" small />} name={t('Back up your wallet')} sub={t('Back up later')} />
    ) : null,
  ].filter(Boolean);
  if (rows.length === 0 && !started) return null;
  return (
    <section className="hm-steps" data-testid="home-next" aria-labelledby="home-next-title">
      <div className="app-panel__head">
        <h2 className="app-head" id="home-next-title">
          {t('Next')}
          {rows.length > 0 && <span className="app-panel__count">{t('{count} steps', { count: rows.length })}</span>}
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="app-label app-t2">{t('Nothing else waits')}</p>
      ) : (
        <Rows>
          {rows.map((row, index) => (
            <li key={index}>{row}</li>
          ))}
        </Rows>
      )}
    </section>
  );
}
