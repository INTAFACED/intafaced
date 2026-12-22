import { Badge, KeyValue, PageSection } from '@/components/trade-ops/kit';
import { requireFounderPage } from '@/lib/founder-page';
import { KillSwitchAudit } from '@/components/trade-ops/kill-switch-audit';
import { KillSwitchExplainer } from '@/components/trade-ops/kill-switch-explainer';
import { KillSwitchMassCancel } from '@/components/trade-ops/kill-switch-mass-cancel';
import { KillSwitchDesk } from '@/components/trade-ops/kill-switch-desk';
import { MatchingControls, VENUE_CONTROL_ACTIONS } from '@/components/trade-ops/matching-controls';
import { BlockerPanel, ReadProblem } from '@/components/trade-ops/blocker-panel';
import { DeskPage } from '@/components/trade-ops/desk-page';
import { tradeAudit, tradeSwitchState, killStateOutcome, MASS_CANCEL_TODAY } from '@/lib/trade-ops/kill-switch-model';
import { BLOCKERS } from '@/lib/trade-ops/blockers';
import { readKillSwitches } from '@/lib/control-plane-client';
import { readConsoleStatus } from '@/lib/console-status';
import { moduleKillBlockedReason } from '@/lib/desk/module-kill-model';
import { isModuleEnabled } from '@/lib/modules';
import { readPauseDesk } from '@/lib/trade-ops/copy-bots-pauses-calls';
import { readHaltDesk } from '@/lib/trade-ops/quant-halts-calls';
import { CopyBotsPauseDesk } from '@/components/trade-ops/copy-bots-pause-desk';
import { QuantHaltDesk } from '@/components/trade-ops/quant-halt-desk';
import { KillSwitchTabs, type KillSwitchTab } from '@/components/trade-ops/kill-switch-tabs';

export const dynamic = 'force-dynamic';

export default async function KillSwitchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session, config } = await requireFounderPage();
  const asked = (await searchParams).tab;
  const tab: KillSwitchTab = asked === 'copy-bots' || asked === 'strategies' ? asked : 'trade';
  const [plane, pauses, halts] = await Promise.all([
    readKillSwitches(),
    readPauseDesk({ session, config }),
    readHaltDesk({ session, config }),
  ]);
  const snapshot = killStateOutcome(plane);
  const writesBlocked = isModuleEnabled('killswitches')
    ? moduleKillBlockedReason(readConsoleStatus())
    : 'The Kill-switches module is turned off in this deployment (ADMIN_MODULES), so the two-founder request flow is not available here.';
  const state = snapshot.kind === 'ok' ? tradeSwitchState(snapshot.data) : null;

  return (
    <DeskPage
      title="Kill switch"
      description="Stop new trade orders for the whole module, pause copy and bots by lead, bot type or symbol, or halt live strategies, and bring them back. Two people are needed for every change, except to halt one strategy."
      asOf={snapshot.asOf}
      state={snapshot.kind === 'ok' ? 'live' : snapshot.kind === 'unknown' ? 'unknown' : 'refused'}
      stateReason={snapshot.kind === 'ok' ? undefined : snapshot.kind === 'unknown' ? snapshot.message : snapshot.code}
    >
      <KillSwitchTabs
        initialTab={tab}
        copyBots={<CopyBotsPauseDesk initial={pauses} userId={session.userId} />}
        strategies={<QuantHaltDesk initial={halts} userId={session.userId} />}
        trade={
          <div className="flex flex-col gap-6">
            <PageSection title="Trade module">
              {snapshot.kind !== 'ok' ? (
                <ReadProblem outcome={snapshot} title="Kill switch state not read" />
              ) : (
                state && (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <Badge tone={state.stopped ? 'warn' : 'lime'} density="dense">
                        {state.stopped ? 'Stopped' : 'Open'}
                      </Badge>
                      <span className="text-sm text-fg-2">
                        {state.stopped
                          ? 'New trade orders are refused with edge.module_killed (503), the expected state while stopped. Cancels and reads still pass.'
                          : 'The edge is accepting new trade orders.'}
                      </span>
                    </div>
                    <KeyValue
                      density="dense"
                      items={[
                        { label: 'State', value: state.stopped ? 'Stopped' : 'Open' },
                        { label: 'Reason', value: state.stopped ? state.reason || null : null },
                        {
                          label: 'Since (UTC)',
                          value: state.since ? state.since.replace('T', ' ').slice(0, 19) : null,
                          hint: 'From the newest audit entry that changed this state.',
                        },
                        { label: 'Changed by', value: state.by, mono: true },
                        { label: 'Confirmed by', value: state.confirmedBy, mono: true },
                      ]}
                    />
                    <KillSwitchDesk
                      initial={plane}
                      initialReadAt={snapshot.kind === 'ok' ? snapshot.asOf : null}
                      writesBlocked={writesBlocked}
                      userId={session.userId}
                    />
                  </div>
                )
              )}
            </PageSection>

            <PageSection title="Audit (trade module, newest first)">
              {snapshot.kind === 'ok' ? (
                <KillSwitchAudit entries={tradeAudit(snapshot.data)} />
              ) : (
                <ReadProblem outcome={snapshot} title="Audit not read" />
              )}
            </PageSection>

            <div className="grid gap-6 lg:grid-cols-2">
              <PageSection title="Venue halt all / resume all">
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-fg-2">
                    Needs a two-person approval: you propose, a different operator approves, then you run it.
                  </p>
                  <MatchingControls actions={VENUE_CONTROL_ACTIONS} />
                </div>
              </PageSection>
              <PageSection title="Mass cancel">
                <div className="flex flex-col gap-3">
                  <BlockerPanel blocker={BLOCKERS.mass_cancel_operator_missing} title="No operator cancel exists" size="inline" />
                  <p className="text-sm text-fg-2">{MASS_CANCEL_TODAY}</p>
                  <KillSwitchMassCancel signedInUserId={session.userId} />
                </div>
              </PageSection>
            </div>

            <PageSection title="What each switch does not do">
              <KillSwitchExplainer />
            </PageSection>
          </div>
        }
      />
    </DeskPage>
  );
}
