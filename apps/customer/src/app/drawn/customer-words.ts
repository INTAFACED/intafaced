import { rawTextIn } from '../../shared/reference';
import { opensInPlace } from '../navigation';

const DEVELOPER_ROOMS = /^\/developers([/?]|$)/;
const HARNESS_ORIGIN = 'http://localhost:3000';
const NAMED_BY_STEPS: Record<string, string> = {
  'risk.approvals_source_unset': 'J-home-ia-12 #6: Approvals says the inbox is not connected "with the code"',
  'risk.incident_feed_unset': 'J-home-ia-12 #6: a feed that cannot be read says so "with code"',
};
const OWN_UID = { value: '00000000-0000-4000-8000-000000000001', rooms: new Set(['/uc', '/account', '/uc/account', '/uc/sub-accounts']) };

export function visibleText(html: string): string {
  return html
    .replace(/<(svg|style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(\w+)\b[^>]*\bclass="[^"]*\blt-sr\b[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(
      /<details\b(?![^>]*\bopen\b)[^>]*>([\s\S]*?)<\/details>/gi,
      (_all, body: string) => body.match(/<summary\b[\s\S]*?<\/summary>/i)?.[0] ?? ' ',
    )
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replaceAll(HARNESS_ORIGIN, 'https://app')
    .replace(/\s+/g, ' ');
}

export function rawCustomerText(room: string, html: string): string[] {
  const path = room.split(/[?#]/)[0] ?? room;
  if ([path, opensInPlace(path) ?? path].some((at) => DEVELOPER_ROOMS.test(at))) return [];
  return rawTextIn(visibleText(html)).filter(
    (value) => !(value in NAMED_BY_STEPS) && !(value === OWN_UID.value && OWN_UID.rooms.has(path)),
  );
}
