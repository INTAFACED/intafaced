import type { Group } from './grid';
import type { StudyKind } from './studies/catalogue';

export interface GroupCommand {
  kind: StudyKind;
  nonce: number;
}

export type GroupCommands = Partial<Record<Group, GroupCommand>>;

export function joinedNonce(commands: GroupCommands, group: Group | null): number {
  return group === null ? 0 : (commands[group]?.nonce ?? 0);
}

export function pendingCommand(command: GroupCommand | null | undefined, applied: number): GroupCommand | null {
  return command && command.nonce > applied ? command : null;
}
