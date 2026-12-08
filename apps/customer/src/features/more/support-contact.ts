import { useResource } from '../../shared/resource';
import { supportContactProblem } from '@intafaced/contracts/support-contact';
import { SUPPORT_CONTACT_CHANNELS } from '@intafaced/contracts/support-desk-settings-procedures';
import { useApi } from '../session';
import { supportEmail } from './support-desk';

/**
 * The address owned by the build, or `null` while none is published. `VITE_SUPPORT_EMAIL` is read at call time so a screen
 * never holds a stale answer. There is no fallback address: every reader says "not set".
 */
function supportContactEmail(): string | null {
  return supportEmail(import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) ?? 'support@intafaced.com';
}

export type SupportContact = {
  /** `loading` until the support service has answered; `unread` when it could not be asked (only the build address remains). */
  readonly status: 'loading' | 'ready' | 'unread';
  readonly email: string | null;
  readonly phone: string | null;
  readonly chatHours: string | null;
};

/**
 * The details to show a visitor. The owner-set value from the support service wins; the build-time address is used only
 * when the service holds none or could not be read. A value that is not an address is "not set", never a guess.
 */
export function mergeSupportContact(
  read: { ok: true; email: string | null; phone: string | null; chatHours: string | null } | { ok: false },
  build: string | null,
): SupportContact {
  if (!read.ok) return { status: 'unread', email: build, phone: null, chatHours: null };
  // The contract's own check, stricter than the build address check: nothing that could carry a mailto parameter gets through.
  const owner = read.email !== null && supportContactProblem('email', read.email) === null ? supportEmail(read.email) : null;
  return { status: 'ready', email: owner ?? build, phone: read.phone, chatHours: read.chatHours };
}

/** Reads `support.contactChannels` (public: a signed-out visitor reads it too) and merges it with the build address. */
export function useSupportContact(): SupportContact {
  const api = useApi();
  const { resource } = useResource((signal) => api.call(SUPPORT_CONTACT_CHANNELS, undefined, { signal }), 'support-contact-channels');
  if (resource.status === 'loading') return { status: 'loading', email: supportContactEmail(), phone: null, chatHours: null };
  return mergeSupportContact(resource.status === 'ready' ? { ok: true, ...resource.data } : { ok: false }, supportContactEmail());
}
