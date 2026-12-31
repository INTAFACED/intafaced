import {
  MOST_WATCHED_SCANS,
  NOTIFY_REMOVE_SCAN,
  NOTIFY_SET_SCAN_ACTIVE,
  NOTIFY_WATCH_SCAN,
  NOTIFY_WATCHED_SCANS,
  SCAN_LIMIT,
  type WatchedScan as Kept,
} from '@intafaced/contracts/notify-scan-procedures';
import { scanConditionWords } from '@intafaced/conditions/scan-match';
import { settleFailure } from '../../features/notifications/screen/alerts-model';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Refused } from '../plug';
import type { ScanAlerts, WatchedScan } from '../plug/scans';
import { clock } from './orders/words';

/** Our service looks every minute. After so long without a look nothing can be told, and that is said. */
const BLIND_AFTER_MS = 10 * 60_000;
const no = (what: string, words: string): Refused => ({ refused: `next.scan_${what}`, words });
const SIGN_IN = no('sign_in', 'Sign in first. What you watch is kept with your account.');

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
function saidBy(answer: Failed): Refused {
  if (JSON.stringify(answer).includes(SCAN_LIMIT))
    return no('many', `You watch ${MOST_WATCHED_SCANS} scans, which is as many as you may. Take one away under Alerts first.`);
  const settled = settleFailure(answer);
  if (settled.kind === 'unknown') return no('unanswered', 'No answer came. Look under Alerts before you try again.');
  if (settled.refusal === 'signedOut' || settled.refusal === 'accountChanged') return SIGN_IN;
  if (settled.refusal === 'notFound') return no('gone', 'That one is gone.');
  return no('refused', 'Our service didn’t take it, so nothing changed. Try again in a moment.');
}

export function shownScan({ id, scanId, name, ask, active, checkedAt, createdAt, rang }: Kept, now = Date.now()): WatchedScan {
  const seen = Date.parse(checkedAt ?? createdAt);
  return {
    id,
    scanId,
    name,
    ask,
    says: ask.when.map((one) => scanConditionWords(one, ask.span)).join(' · '),
    paused: !active,
    why: active && now - seen > BLIND_AFTER_MS ? `Nobody has been able to look since ${clock(seen)}, so it can’t tell you anything.` : null,
    rang: rang && { at: Date.parse(rang.at), markets: rang.symbols },
  };
}
export async function readScans(api: ApiClient, signal: AbortSignal): Promise<ApiResult<readonly WatchedScan[]>> {
  const answer = await api.call(NOTIFY_WATCHED_SCANS, {}, { signal });
  if (!answer.ok) return answer;
  // Where our service can't read the markets, only an open desk can watch a scan.
  if (!answer.data.kept) return { ok: false, reason: 'not_supported', message: 'Only an open desk can watch a scan right now.' };
  return { ok: true, data: answer.data.scans.map((one) => shownScan(one)) };
}

export async function watchScan(
  { api, user }: { readonly api: ApiClient; readonly user: string | null },
  { id, name, ask: { span, which, floor, when } }: Parameters<ScanAlerts['start']>[0],
): Promise<{ words: string } | Refused> {
  if (user === null) return SIGN_IN;
  const answer = await api.call(NOTIFY_WATCH_SCAN, {
    scanId: id,
    name,
    ask: { span, which, floor, when: when.map((one) => ({ ...one })) },
  });
  if (!answer.ok) return saidBy(answer);
  return { words: `Watching ${name}, also with the app closed. You hear of new matches here, and on a phone whose messages are on.` };
}
export async function pauseScan(api: ApiClient, id: string, paused: boolean): Promise<{ id: string } | Refused> {
  const answer = await api.call(NOTIFY_SET_SCAN_ACTIVE, { id, active: !paused });
  return answer.ok ? { id } : saidBy(answer);
}
export async function removeScan(api: ApiClient, id: string): Promise<{ id: string } | Refused> {
  const answer = await api.call(NOTIFY_REMOVE_SCAN, { id });
  return answer.ok ? { id } : saidBy(answer);
}
