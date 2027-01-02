const OPS_SUPPORT_MOUNTAIN = 'ops.support' as const;
const AGENTS_SUPPORT_ASSIST = 'agents.support' as const;

const DESK_STAGE = '4-audited-grounded-desk' as const;

export type DeskVsAgentSplit = {
  readonly deskMountain: typeof OPS_SUPPORT_MOUNTAIN;
  readonly agentAssist: typeof AGENTS_SUPPORT_ASSIST;
  readonly stage: typeof DESK_STAGE;
  readonly accountStateSource: 'svc-identity';
  readonly deskStandalone: true;
};

export function deskVsAgentSplit(): DeskVsAgentSplit {
  return {
    deskMountain: OPS_SUPPORT_MOUNTAIN,
    agentAssist: AGENTS_SUPPORT_ASSIST,
    stage: DESK_STAGE,
    accountStateSource: 'svc-identity',
    deskStandalone: true,
  };
}
