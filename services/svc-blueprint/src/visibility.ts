import type { Visibility } from '@intafaced/contracts';

export function mayViewCard(input: {
  readonly viewerId: string;
  readonly subjectUserId: string;
  readonly visibility: Visibility;
  readonly sameCrew: boolean;
}): boolean {
  if (input.viewerId === input.subjectUserId) return true;
  if (input.visibility === 'private') return false;
  if (input.visibility === 'public') return true;
  return input.sameCrew;
}
