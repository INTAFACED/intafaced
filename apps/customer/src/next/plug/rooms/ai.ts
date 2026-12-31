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
