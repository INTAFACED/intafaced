import { adminBffSession } from '@/lib/admin-bff-gate';
import { loadConsoleMode, consoleModeExecute } from '@/lib/console-mode/server';
import { handleStep } from '@/lib/desk/step-route';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return Response.json(await loadConsoleMode(session), { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return handleStep(request, session, {
    kinds: ['ops.console_mode.on', 'ops.console_mode.off'],
    check: () => null,
    execute: consoleModeExecute(session),
  });
}
