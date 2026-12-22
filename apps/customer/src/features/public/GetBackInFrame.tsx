import { useId, type FormEvent, type ReactNode, type Ref } from 'react';
import { CardNote, Col, Grid, Icon, OnlyOn, PageHead, Pane, PaneRow, Panel, StatusWord, useAppProduct } from '@intafaced/ui/app';
import { WayInDesk } from './way-in-desk/WayInDesk';
import { useSession } from '../session';
import { recoveryCopy } from './password-recovery-copy';

type Fact = { key: string; title: string; body: ReactNode };

export function GetBackInFrame({
  signInHref,
  title,
  intro,
  clock,
  task,
  facts,
  desk,
}: {
  signInHref: string;
  title?: string;
  intro?: string;
  clock?: ReactNode;
  task: ReactNode;
  facts?: readonly Fact[];
  desk?: { title: string; facts: readonly Fact[] };
}) {
  const { t } = recoveryCopy.useCopy();
  const { session, restoreFailed } = useSession();
  const known = Boolean(session) || restoreFailed;
  if (useAppProduct() === 'desktop') {
    const shown = desk?.facts ?? facts;
    return (
      <WayInDesk
        room="get-back-in"
        label={desk?.title ?? title ?? t('title')}
        checks={false}
        task={
          <Pane level={1} title={desk?.title ?? title ?? t('title')} sub={intro} tools={clock}>
            {task}
          </Pane>
        }
        facts={
          shown && (
            <PaneRow cols={`repeat(${shown.length}, minmax(0, 1fr))`}>
              {shown.map((fact) => (
                <Pane key={fact.key} title={fact.title} flush>
                  {fact.body}
                </Pane>
              ))}
            </PaneRow>
          )
        }
      />
    );
  }
  return (
    <div data-room="get-back-in" data-system="app" className="app-shell app-canvas app-gbi" data-palette="titanium">
      <OnlyOn on="phone">
        <header className="app-topbar-p" data-layer="nav" data-obscures="top">
          <a className="app-iconkey" href={known ? '/home' : signInHref} aria-label={t('back')}>
            <Icon name="back" />
          </a>
          {title === undefined ? <span className="app-grow" /> : <h1 className="app-title">{title}</h1>}
          <a className="app-iconkey" href="/help" aria-label={t('help')}>
            <Icon name="help" />
          </a>
        </header>
      </OnlyOn>
      <main id="main" tabIndex={-1} className="app-main">
        {facts === undefined ? (
          <Grid>{task}</Grid>
        ) : (
          <Grid>
            <PageHead title={title ?? t('title')} words={intro ?? ''} aside={clock} />
            <Col span={7} stack="col">
              {task}
            </Col>
            <Col span={5} stack="col">
              {facts.map((fact) => (
                <Panel key={fact.key} title={fact.title}>
                  {fact.body}
                </Panel>
              ))}
            </Col>
          </Grid>
        )}
      </main>
    </div>
  );
}

export function GetBackInCard({
  title,
  headingRef,
  lede,
  done = false,
  children,
  step,
  action,
  onSubmit,
  formRef,
  id,
  testId,
}: {
  title: ReactNode;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
  lede: ReactNode;
  done?: boolean;
  children?: ReactNode;
  step?: ReactNode;
  action: ReactNode;
  onSubmit?: ((event: FormEvent<HTMLFormElement>) => void) | undefined;
  formRef?: Ref<HTMLFormElement> | undefined;
  id?: string;
  testId?: string;
}) {
  const { t } = recoveryCopy.useCopy();
  const heading = useId();
  const inside = (
    <>
      <div className="app-sheet__body">
        {done && (
          <div className="app-receipt">
            <span className="app-receipt__mark" data-obsidian-check="true" aria-hidden="true">
              <Icon name="check" />
            </span>
          </div>
        )}
        <p className="app-gbi__lede">{lede}</p>
        {children}
      </div>
      <div className="app-sheet__foot app-sheet__foot--end">
        <span className="app-label">{step}</span>
        {action}
      </div>
    </>
  );
  return (
    <section
      className="app-plane app-plane--solid app-gbi__card"
      data-focus-sheet="v2-solid"
      aria-labelledby={heading}
      id={id}
      data-testid={testId}
    >
      <div role={done ? 'status' : undefined}>
        <div className="app-sheet__head">
          <h2 className="app-head" id={heading} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
          {done && <StatusWord tone="done">{t('stateDone')}</StatusWord>}
        </div>
        {onSubmit ? (
          <form ref={formRef} method="post" onSubmit={onSubmit} noValidate>
            {inside}
          </form>
        ) : (
          inside
        )}
      </div>
    </section>
  );
}

export function CardRefusal({ id, name, sub, icon = 'alert' }: { id?: string; name: ReactNode; sub?: ReactNode; icon?: 'alert' | 'lock' }) {
  return (
    <div role="alert" id={id}>
      <CardNote icon={icon} name={name} sub={sub} />
    </div>
  );
}
