import type { FounderCallFailure } from '@/lib/desk';
import { explainRefusal, type RefusalView } from '@/lib/refusal-copy';

export const SUPPORT_OPS_FORBIDDEN = 'Your console session does not have support operations permission';

export const SUPPORT_OPS_FORBIDDEN_BODY =
  'svc-support checks the support-staff permission (support:ops) itself and refused. Founder sign-in does not carry it today; granting it is pending in identity.';

interface Entry {
  readonly title: string;
  readonly body: string;
  readonly next: string;
}

const BY_SUPPORT_CODE: Readonly<Record<string, Entry>> = {
  'support.comment_secret_refused': {
    title: 'The text holds a card number or a recovery phrase',
    body: 'svc-support stored nothing. A card number or a wallet recovery phrase never goes onto a request.',
    next: 'Take it out and send again. If the customer shared one, tell them to treat it as exposed.',
  },
  'support.not_found': {
    title: 'No such ticket',
    body: 'svc-support does not have that ticket.',
    next: 'Go back to the queue and open the ticket again.',
  },
  'support.transition_same_status': {
    title: 'The ticket is already in that status',
    body: 'Nothing needed to change.',
    next: 'Read the ticket to see where it is now.',
  },
  'support.transition_illegal': {
    title: 'svc-support does not allow that status change',
    body: 'Open, pending and on-hold tickets can move to any other status except themselves. A resolved ticket can reopen or close. A closed ticket stays closed.',
    next: 'Pick a status the page offers, or read the ticket to see where it is now.',
  },
  'support.hold_reason_required': {
    title: 'Say why the request is on hold',
    body: 'A request is only put on hold with a reason. The customer sees it in their history.',
    next: 'Write the reason and send again. Nothing was changed.',
  },
  'support.comment.terminal': {
    title: 'This ticket is closed',
    body: 'A closed ticket takes no more replies.',
    next: 'If the customer needs more help, they start a new request.',
  },
  'support.settle.refused': {
    title: 'svc-support will not do that to a money request',
    body: 'A ticket escalated as a money request cannot be settled or closed from support. A support channel never moves money.',
    next: 'Nothing was changed. The money team owns this one.',
  },
  'support.stale_ticket': {
    title: 'The request changed since you opened it',
    body: 'Someone else changed this request after you read it, so your change was not made.',
    next: 'Nothing was written. Reload the ticket, then send again if it still fits.',
  },
  'support.ticket_closed': {
    title: 'This ticket is closed',
    body: 'svc-support changes nothing on a closed ticket.',
    next: 'Nothing was changed.',
  },
};

const SUPPORT_CODE = /\bsupport(?:\.[a-z0-9_]+)+/;

function supportCodeOf(message: string, code: string | null): string | null {
  return SUPPORT_CODE.exec(message)?.[0] ?? (code && SUPPORT_CODE.test(code) ? code : null);
}

export function explainSupportFailure(result: FounderCallFailure<unknown>): RefusalView {
  switch (result.kind) {
    case 'forbidden': {
      const code = supportCodeOf(result.refusal.message, result.refusal.code);
      if (code && BY_SUPPORT_CODE[code]) return { ...BY_SUPPORT_CODE[code], code, changed: 'no' };
      if (result.refusal.status === 401) return explainRefusal('admin.session_required', 401, false);
      return {
        title: SUPPORT_OPS_FORBIDDEN,
        body: SUPPORT_OPS_FORBIDDEN_BODY,
        next: 'Nothing was changed. This control works once the permission is granted.',
        code: result.refusal.code ?? 'scope.denied',
        changed: 'no',
      };
    }
    case 'refused': {
      const named = supportCodeOf(result.refusal.message, result.refusal.code);
      const known = named ? BY_SUPPORT_CODE[named] : undefined;
      if (known) return { ...known, code: named, changed: 'no' };
      if (result.refusal.status === 404) return { ...BY_SUPPORT_CODE['support.not_found']!, code: named, changed: 'no' };
      return explainRefusal(named ?? result.refusal.code, result.refusal.status, false);
    }
    case 'not_built':
      return {
        title: 'svc-support has not switched this on',
        body: 'The service answered that it has no such operation on this deployment.',
        next: 'Nothing was changed. Ask engineering.',
        code: 'not_built',
        changed: 'no',
      };
    case 'unavailable':
      return explainRefusal(null, 503, result.uncertain);
    case 'invalid':
      return {
        title: 'The outcome is not known',
        body: 'svc-support answered in a shape this console does not understand, so it cannot say whether this went through.',
        next: 'Read the ticket again before doing anything twice.',
        code: null,
        changed: 'unknown',
      };
  }
}
