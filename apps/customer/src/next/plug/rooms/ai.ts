import type { AssistantInbox, AssistantJob, AssistantProposal } from '../person.ts';
import type { LabDraft, LabPart } from '../lab.ts';
export type TestIdea = Extract<AssistantProposal, { tool: 'test' }>;
export interface Connector {
  membership(
    more: import('../more.ts').More | undefined,
    payment: Extract<AssistantProposal, { tool: 'prepare_payment' }>,
  ): Promise<string | null>;
  job(
    job: AssistantJob,
    now: number,
  ): {
    state: 'expired' | 'locked' | 'ended' | 'connected' | 'draft' | 'reviewed' | 'stopped';
    test: TestIdea | undefined;
    limits: Extract<AssistantProposal, { tool: 'prepare_run' }> | undefined;
    payment: Extract<AssistantProposal, { tool: 'prepare_payment' }> | undefined;
  };
  read(lab: LabPart, idea: TestIdea): Promise<{ ok: true; draft: LabDraft } | { ok: false; words: string }>;
  share(inbox: AssistantInbox, id: string, testId: string): Promise<boolean>;
  sentence(idea: TestIdea): string;
  matching(publicCode: string): string;
  download(invite: string): boolean;
}

export type AssistantRunState = 'not_started'|'waiting'|'running'|'stopping'|'open'|'closed'|'unknown';
/** A completed owner review grants no evidence that an order was sent or a position closed. */
export function runState(job:AssistantJob,runs:import('../../plug.ts').Known<readonly import('../alone.ts').AloneRun[]>,now:number):AssistantRunState {
  if(runs.is!=='known'||now-runs.at>15000) return 'unknown';
  const run=runs.value.find(r=>r.id===job.id);
  const seen=job.stopped?.exposure;
  if(!run) return job.stopped || job.ownerSawStart || job.reviewedTest ? 'unknown':'not_started';
  if(run.state!=='over') return job.stopped?'unknown':run.state;
  if(run.leaving || !run.holds) return 'unknown';
  if(run.holds.length) return run.closing&&!run.needsThem?'stopping':'open';
  if(run.needsThem || run.closing || seen?.state!=='closed') return 'unknown';
  return 'closed';
}
