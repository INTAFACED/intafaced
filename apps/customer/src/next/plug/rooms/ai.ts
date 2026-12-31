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
  /** Opens an invitation for one assistant. Null: it couldn't be opened. */
  begin(inbox: Pick<AssistantInbox, 'decide'>): Promise<Invitation | null>;
}
export interface Connector extends Pairing {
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
