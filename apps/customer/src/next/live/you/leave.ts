/** Signing out. It never waits for a file that may not come, so it stands apart from everything else that somebody can change. */
import { signOut } from '../../../features/session/page-session';
import type { ApiClient } from '../../../shared/api';
import type { Answer } from '../../plug/person';
import { done } from './parts';
import { disconnectPushForSignOut } from './telling';

export async function leave(api: ApiClient, userId: string): Promise<Answer> {
  await disconnectPushForSignOut(api, userId);
  await signOut();
  return done('Signed out.');
}
