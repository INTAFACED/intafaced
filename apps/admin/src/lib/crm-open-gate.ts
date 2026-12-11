export type OpenDecision = { apply: false } | { apply: true; changedRecord: boolean; showMobileDetail: boolean };

export function createOpenGate() {
  let latest = 0;
  let selected = '';
  return {
    begin(): number {
      return ++latest;
    },
    isCurrent(call: number): boolean {
      return call === latest;
    },
    selected(): string {
      return selected;
    },
    clear(): void {
      selected = '';
    },
    settle(call: number, id: string, silent: boolean, reveal = true): OpenDecision {
      if (call !== latest) return { apply: false };
      if (silent && selected !== id) return { apply: false };
      const changedRecord = selected !== id;
      selected = id;
      return { apply: true, changedRecord, showMobileDetail: !silent && reveal };
    },
  };
}

type DraftSource = {
  opportunity: { ownerUserId: string; stage: string; nextAction?: { description: string; dueAt: string } | null };
};
type DiscardSource = DraftSource & { opportunity: { id: string; revision: number } };
export function formAfterDiscard(detail: DiscardSource, toLocalDate: (iso: string) => string) {
  const fields = draftOf(detail, toLocalDate);
  return {
    ...fields,
    editDescription: fields.actionDescription,
    editDue: fields.actionDue,
    base: { id: detail.opportunity.id, revision: detail.opportunity.revision },
  };
}
export function draftOf(detail: DraftSource, toLocalDate: (iso: string) => string) {
  const next = detail.opportunity.nextAction;
  return {
    newOwner: detail.opportunity.ownerUserId,
    newStage: detail.opportunity.stage,
    actionDescription: next?.description ?? '',
    actionDue: next?.dueAt ? toLocalDate(next.dueAt) : '',
  };
}

export type ActionValue = { description: string; due: string };
export type ActionFields = { editDescription: string; editDue: string; actionDescription: string; actionDue: string };

export function rebaseActionFields(current: ActionFields, loaded: ActionValue, next: ActionValue): ActionFields {
  return {
    editDescription: followRecord(current.editDescription, loaded.description, next.description),
    editDue: followRecord(current.editDue, loaded.due, next.due),
    actionDescription: followRecord(current.actionDescription, loaded.description, next.description),
    actionDue: followRecord(current.actionDue, loaded.due, next.due),
  };
}

export function followRecord(current: string, loaded: string, next: string): string {
  return current === loaded ? next : current;
}
