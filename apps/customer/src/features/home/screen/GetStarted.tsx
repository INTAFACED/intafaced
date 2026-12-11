import { Check, ChevronRight } from 'lucide-react';
import { Button, ButtonLink, Fold, ProgressSegments } from '@intafaced/ui/lit';
import { homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { Ghost, StatusTag } from './volt-parts';
import { progress, type Step, type StepId, type StepStatus } from './started';

const TITLE = {
  register: 'Step register',
  secure: 'Step secure',
  deposit: 'Step deposit',
  trade: 'Step trade',
  alert: 'Step alert',
} as const satisfies Record<StepId, string>;
const LABEL = {
  register: 'Step label register',
  secure: 'Step label secure',
  deposit: 'Step label deposit',
  trade: 'Step label trade',
  alert: 'Step label alert',
} as const satisfies Record<StepId, string>;
const HINT = {
  register: 'Step register hint',
  secure: 'Step secure hint',
  deposit: 'Step deposit hint',
  trade: 'Step trade hint',
  alert: 'Step alert hint',
} as const satisfies Record<StepId, string>;

function Mark({ status }: { status: StepStatus }) {
  return (
    <span data-status={status} aria-hidden="true">
      {status === 'done' ? <Check size={14} strokeWidth={3} /> : null}
    </span>
  );
}

function Trailing({ step }: { step: Step }) {
  const { t } = homeCopy.useCopy();
  switch (step.status) {
    case 'done':
      return <StatusTag status="filled" label={t('Done')} />;
    case 'checking':
      return <Ghost shape="text" count={1} />;
    case 'unknown':
      return <span className="lt-hint">{t('Couldn’t check')}</span>;
    default:
      return <ChevronRight size={20} aria-hidden="true" />;
  }
}

function Row({ step }: { step: Step }) {
  const { t } = homeCopy.useCopy();
  const done = step.status === 'done';
  const body = (
    <>
      <Mark status={step.status} />
      <span className="lt-lines">
        <span data-testid="home-started__title" data-done={done}>
          {t(TITLE[step.id])}
        </span>
        {done ? null : <span className="lt-hint">{t(HINT[step.id])}</span>}
      </span>
      <Trailing step={step} />
    </>
  );
  return (
    <li>
      <a
        data-testid="home-started__row"
        className="lt-row-link"
        data-span="row"
        href={step.href}
        data-step={step.id}
        data-status={step.status}
      >
        {body}
      </a>
    </li>
  );
}

export function GetStarted({
  steps,
  onHide,
  main = false,
}: {
  steps: Step[];
  onHide: () => void;
  main?: boolean;
}) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const count = progress(steps);
  const next = steps.find((step) => step.status === 'todo') ?? steps.find((step) => step.status === 'unknown');
  return (
    <section data-testid="home-started" className="hm-started" aria-labelledby="home-started-title">
      <div className="hm-started-head">
        <h2 id="home-started-title">{command.t('Your next step')}</h2>
        <span data-testid="home-started__count" className="lt-hint">
          {count.settled ? t('Steps done', { done: count.done, total: count.total }) : <Ghost shape="text" count={1} />}
        </span>
      </div>
      {next ? (
        <>
          <p className="hm-started-headline">{t(TITLE[next.id])}</p>
          <p className="hm-started-hint">{t(HINT[next.id])}</p>
        </>
      ) : null}
      <div className="hm-started-progress">
        <ProgressSegments total={count.total} done={count.done} label={t('Steps done', { done: count.done, total: count.total })} />
        <ol className="hm-step-labels" aria-hidden="true">
          {steps.map((step) => (
            <li key={step.id} data-done={step.status === 'done'}>
              <a href={step.href} data-label-step={step.id} tabIndex={-1}>
                {command.t(LABEL[step.id])}
              </a>
            </li>
          ))}
        </ol>
      </div>
      <div className="hm-started-actions">
        {next && next.status === 'todo' ? (
          <ButtonLink tone={main ? 'primary' : 'secondary'} href={next.href} data-testid="home-started__go">
            {command.t('Step go')}
          </ButtonLink>
        ) : null}
        <Button tone="quiet" onClick={onHide} aria-label={t('Hide Get started')}>
          {command.t('Later')}
        </Button>
      </div>
      <Fold title={command.t('All steps')} count={count.total} className="hm-started-all">
        <ul className="hm-started-list">
          {steps.map((step) => (
            <Row key={step.id} step={step} />
          ))}
        </ul>
      </Fold>
    </section>
  );
}

export function NextStepHead({ steps }: { steps: Step[] }) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const count = progress(steps);
  const read = steps.length > 0 && count.settled;
  return (
    <div className="hm-started" data-testid="home-next-head">
      <div className="hm-started-head">
        <h2>{command.t('Your next step')}</h2>
        {read ? <span className="lt-hint">{t('Steps done', { done: count.done, total: count.total })}</span> : null}
      </div>
      {read ? (
        <ProgressSegments total={count.total} done={count.done} label={t('Steps done', { done: count.done, total: count.total })} />
      ) : null}
    </div>
  );
}
