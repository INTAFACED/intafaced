import type { AssistantInbox, AssistantJob, AssistantProposal } from '../person.ts';
import type { LabDraft, LabPart } from '../lab.ts';
export type TestIdea = Extract<AssistantProposal, { tool: 'test' }>;
/** Five minutes for one assistant. Only the program in the saved file can answer it. */
export interface Invitation {
  readonly id: string;
  readonly file: string;
  /** Saves the connector in the person's downloads. */
  save(): void;
}
/** What a page needs to connect an assistant. */
export interface Pairing {
  /** The six words the person compares with what their assistant shows, for this invitation and this whole key. */
  matching(invite: string, pairing: string): string;
  /** Whether a program without a browser gets through to us. `shut`: a sign-in of its own stands in front of this address. `unread`: nobody could say. */
  way(): Promise<'open' | 'shut' | 'unread'>;
  /** Opens an invitation for one assistant. Null: it couldn't be opened. */
  begin(inbox: Pick<AssistantInbox, 'decide'>): Promise<Invitation | null>;
}
export type MembershipCheck = { is: 'ready'; page: string } | { is: 'changed' | 'unread' };
export interface Connector extends Pairing {
  membershipCheck(
    more: import('../more.ts').More | undefined,
    payment: Extract<AssistantProposal, { tool: 'prepare_payment' }>,
  ): Promise<MembershipCheck>;
  paid(job: AssistantJob, items: readonly import('../pay.ts').PayItem[]): import('../pay.ts').PayItem | null;
  shareReceipt(inbox: AssistantInbox, jobId: string, itemId: string): Promise<boolean>;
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
}

/** `never`: its start ended before it could trade. The service keeps when one began, so that needs nothing from the exchange. */
export type AssistantRunState = 'not_started' | 'waiting' | 'running' | 'stopping' | 'open' | 'closed' | 'never' | 'unknown';
/** A completed owner review grants no evidence that an order was sent or a position closed. */
export function runState(
  job: AssistantJob,
  runs: import('../../plug.ts').Known<readonly import('../alone.ts').AloneRun[]>,
  now: number,
): AssistantRunState {
  if (runs.is !== 'known' || now - runs.at > 15000) return 'unknown';
  const run = runs.value.find((r) => r.id === job.id);
  const seen = job.stopped?.exposure;
  // A yes alone says nothing. With the refusal of its start beside it, a fresh list without that run does.
  if (!run) return job.stopped || job.ownerSawStart || (job.reviewedTest && !job.refused) ? 'unknown' : 'not_started';
  if (run.state !== 'over') return job.stopped ? 'unknown' : run.state;
  // Nobody confirms its end at the exchange: that is only asked about one that began.
  if (run.began === null && !run.leaving && !run.closing && !run.holds?.length) return 'never';
  if (run.leaving || !run.holds) return 'unknown';
  if (run.holds.length) return run.closing && !run.needsThem ? 'stopping' : 'open';
  if (run.needsThem || run.closing || seen?.state !== 'closed') return 'unknown';
  return 'closed';
}
