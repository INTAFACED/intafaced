import { useResource } from '../../shared/resource';
import { supportContactProblem } from '@intafaced/contracts/support-contact';
import { SUPPORT_CONTACT_CHANNELS } from '@intafaced/contracts/support-desk-settings-procedures';
import { useApi } from '../session';
import { supportEmail } from './support-desk';

function supportContactEmail(): string | null {
  return supportEmail(import.meta.env.VITE_SUPPORT_EMAIL as string | undefined);
}

export type SupportContact = {
  readonly status: 'loading' | 'ready' | 'unread';
  readonly email: string | null;
  readonly phone: string | null;
  readonly chatHours: string | null;
};

function mergeSupportContact(
  read: { ok: true; email: string | null; phone: string | null; chatHours: string | null } | { ok: false },
  build: string | null,
): SupportContact {
  if (!read.ok) return { status: 'unread', email: build, phone: null, chatHours: null };
  const owner = read.email !== null && supportContactProblem('email', read.email) === null ? supportEmail(read.email) : null;
  return { status: 'ready', email: owner ?? build, phone: read.phone, chatHours: read.chatHours };
}

export function useSupportContact(): SupportContact {
  const api = useApi();
  const { resource } = useResource((signal) => api.call(SUPPORT_CONTACT_CHANNELS, undefined, { signal }), 'support-contact-channels');
  if (resource.status === 'loading') return { status: 'loading', email: supportContactEmail(), phone: null, chatHours: null };
  return mergeSupportContact(resource.status === 'ready' ? { ok: true, ...resource.data } : { ok: false }, supportContactEmail());
}
