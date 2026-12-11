export type NextActionRecord = { description: string; dueAt: string } | null | undefined;

export function nextEditorDirty(
  record: NextActionRecord,
  fields: { description: string; due: string },
  toLocalDate: (iso: string) => string,
): boolean {
  if (!record) return false;
  return fields.description.trim() !== record.description || fields.due !== toLocalDate(record.dueAt);
}

export const nextEditorOpen = (openedByFounder: boolean, dirty: boolean): boolean => openedByFounder || dirty;
