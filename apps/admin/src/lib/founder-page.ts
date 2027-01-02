import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { signInFor, WANTED_HEADER } from './wanted-page';
import { AdminSessionError, adminSessionConfig, authorizeAdminRequest } from './founder-session';

const ASK_AGAIN_AFTER_MS = [250, 750];

function noAnswer(error: unknown): boolean {
  if (!(error instanceof AdminSessionError)) return false;
  if (error.code === 'admin.upstream_unavailable') return true;
  return error.code === 'admin.upstream_refused' && (error.status >= 500 || error.status === 408 || error.status === 429);
}

export async function requireFounderPage() {
  let wanted: string | null = null;
  for (let asked = 0; asked <= ASK_AGAIN_AFTER_MS.length; asked += 1) {
    try {
      const config = adminSessionConfig();
      const incoming = await headers();
      wanted = incoming.get(WANTED_HEADER);
      if (incoming.get('host') !== new URL(config.origin).host) throw new Error('admin.session_origin');
      return await authorizeAdminRequest(new Request(`${config.origin}/`, { headers: { cookie: incoming.get('cookie') ?? '' } }));
    } catch (error) {
      if (!noAnswer(error)) redirect(signInFor(wanted));
      const wait = ASK_AGAIN_AFTER_MS[asked];
      if (wait === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw new Error('admin.upstream_unavailable');
}
