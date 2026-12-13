const OPS_SUPPORT_MOUNTAIN = 'ops.support' as const;
const AGENTS_SUPPORT_ASSIST = 'agents.support' as const;

const DESK_STAGE = '4-audited-grounded-desk' as const;

const DESK_OWNS = [
  'tickets',
  'kb',
  'operator_queue',
  'ticket_events_audit',
  'account_state_read_via_identity',
  'escalation_case_file',
] as const;

const DESK_DOES_NOT = [
  'metered_agent_sessions',
  'invent_ledger_balances',
  'replace_human_queue_ownership',
  'agents.support_product_complete',
] as const;

export type DeskVsAgentSplit = {
  readonly deskMountain: typeof OPS_SUPPORT_MOUNTAIN;
  readonly agentAssist: typeof AGENTS_SUPPORT_ASSIST;
  readonly stage: typeof DESK_STAGE;
  readonly deskOwns: readonly string[];
  readonly deskDoesNot: readonly string[];
  readonly accountStateSource: 'svc-identity';
  readonly deskStandalone: true;
};

export function deskVsAgentSplit(): DeskVsAgentSplit {
  return {
    deskMountain: OPS_SUPPORT_MOUNTAIN,
    agentAssist: AGENTS_SUPPORT_ASSIST,
    stage: DESK_STAGE,
    deskOwns: DESK_OWNS,
    deskDoesNot: DESK_DOES_NOT,
    accountStateSource: 'svc-identity',
    deskStandalone: true,
  };
}
