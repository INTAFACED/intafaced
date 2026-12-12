import type { ReactNode } from 'react';
import { Icon, Key, Row, Rows, Skel, type IconName } from '@intafaced/ui/app';
import { WORK_LIST_CAP_UNSET, type WorkItemKind } from '@intafaced/contracts/home-work-items';
import { commandCopy } from './command-copy';
import { homeCopy } from './copy';
import { NotificationCard } from './deps';
import { HOME_LINKS } from './links';
import { STEP_HINT, STEP_TITLE } from './GetStarted';
import { SEVERITY, WorkDetail, workTitleOf } from './WorkList';
import { HOME_CONFIG_UNWIRED, type WorkList } from './work-list';
import type { useBackupReminder } from './BackupReminder';
import type { useLatestNotice } from './HomeInbox';
import type { Step, StepId } from './started';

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

function Card({ testId, icon, title, sub, end }: { testId: string; icon: IconName; title: ReactNode; sub?: ReactNode; end?: ReactNode }) {
  return (
    <div data-testid={testId}>
      <Row
        size="card"
        lead={<Icon name={icon} small />}
        name={
          <span role="heading" aria-level={2}>
            {title}
          </span>
        }
        sub={sub}
        trailing={end}
      />
    </div>
  );
}

type NextReads = {
  work: WorkList | null;
  retry: () => void;
  hidden: boolean;
  backup: ReturnType<typeof useBackupReminder>;
  notice: ReturnType<typeof useLatestNotice>;
  steps: readonly Step[];
  onAll: () => void;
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
      <Card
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
    <Card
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

function BackupCard({ backup }: Pick<NextReads, 'backup'>) {
  const { t } = commandCopy.useCopy();
  return (
    <Card
      testId="home-backup"
      icon="shield"
      title={t('Back up your wallet')}
      sub={
        <>
          {t('Back up line')} <span className="app-only-l">{t('Back up time')}</span>
        </>
      }
      end={
        <Key variant="grey" href="/wallet/embedded" onFollow={backup.seen}>
          {t('Back up')}
        </Key>
      }
    />
  );
}

export function NextStep(reads: NextReads) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { work, backup, notice, steps } = reads;
  const needs = useWorkCard(reads);
  const step = steps.find((entry) => entry.status === 'todo');
  const reading =
    work?.state === 'loading' || backup.state === 'reading' || notice.reading || steps.some((entry) => entry.status === 'checking');
  const card =
    needs ??
    (reading ? (
      <Skel rows={1} label={command.t('Your next step')} />
    ) : backup.state === 'due' ? (
      <BackupCard backup={backup} />
    ) : notice.latest ? (
      <div data-testid="home-inbox">
        <NotificationCard
          item={notice.latest}
          markets={notice.markets}
          openLabel={command.t('Open')}
          fallbackHref={HOME_LINKS.inbox}
          onOpen={(row) => notice.read(row.id)}
        />
      </div>
    ) : step ? (
      <Card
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
    ) : null);
  return card ? (
    <section className="app-panel" data-testid="home-next" aria-label={command.t('Your next step')}>
      {card}
    </section>
  ) : null;
}

export function NextSteps(reads: NextReads & { busiest: string | null; desk: string | null }) {
  const { t } = commandCopy.useCopy();
  const { backup, steps, busiest, desk } = reads;
  const needs = useWorkCard(reads);
  const trades = desk !== null && steps.some((step) => step.id === 'trade' && step.status !== 'done');
  const rows = [
    needs,
    trades ? (
      <Row
        size="card"
        href={desk}
        lead={<Icon name="trade" small />}
        name={t('Your first trade')}
        sub={
          <>
            {busiest ? <span className="app-only-l">{t('Moving most {market}', { market: busiest })} </span> : null}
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
    ) : null,
    backup.state === 'due' ? (
      <BackupCard backup={backup} />
    ) : backup.wallet ? (
      <Row size="card" lead={<Icon name="shield" small />} name={t('Back up your wallet')} sub={t('Back up later')} />
    ) : null,
  ].filter((row) => row !== null);
  if (rows.length === 0) return null;
  return (
    <section className="hm-steps" data-testid="home-next" aria-labelledby="home-next-title">
      <div className="app-panel__head">
        <h2 className="app-head" id="home-next-title">
          {t('Next')}
          <span className="app-panel__count">{t('{count} steps', { count: rows.length })}</span>
        </h2>
      </div>
      <Rows>
        {rows.map((row, index) => (
          <li key={index}>{row}</li>
        ))}
      </Rows>
    </section>
  );
}
