/**
 * The account's Social settings (`social.settings`, intafaced#14388): whether the person joined Social and whether their
 * social profile is private. The desk's Social widgets and the settings dialog's Social pages each read the record; a write
 * from one tells the others on the page to read it again, so a widget leaves its join state as soon as Join is pressed
 * anywhere. Signed out there is no record: the widget says to sign in.
 */
import {
  SOCIAL_SETTINGS_NAMESPACE,
  socialSettingsPreferenceSchema,
  socialSettingsRequestId,
  type SocialSettingsValue,
} from '@intafaced/contracts/social-settings-preferences';
import { useCallback } from 'react';
import { z } from 'zod';
import { useAccountRecord, type AccountRecord, type RecordWrite } from '../../../features/preferences/account-record';
import { useEventListener } from '../../../shared/outside';

export type { SocialSettingsValue };

const storedSchema = socialSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY: SocialSettingsValue = {};
/** The page event a stored write sends, so every other reader of the record reads it again. */
export const SOCIAL_SETTINGS_CHANGED = 'intafaced:social-settings-changed';

export interface SocialSettings {
  record: AccountRecord<SocialSettingsValue>;
  change: (update: (value: SocialSettingsValue) => SocialSettingsValue) => Promise<RecordWrite>;
}

export function useSocialSettings(): SocialSettings {
  const account = useAccountRecord<SocialSettingsValue>({
    namespace: SOCIAL_SETTINGS_NAMESPACE,
    schema: socialSettingsPreferenceSchema,
    stored: storedSchema,
    empty: EMPTY,
    requestId: socialSettingsRequestId,
  });
  const { refresh, change: write } = account;
  useEventListener(typeof window === 'undefined' ? null : window, SOCIAL_SETTINGS_CHANGED, () => void refresh());
  const change = useCallback(
    async (update: (value: SocialSettingsValue) => SocialSettingsValue) => {
      const done = await write(update);
      if (done.ok && typeof window !== 'undefined') window.dispatchEvent(new Event(SOCIAL_SETTINGS_CHANGED));
      return done;
    },
    [write],
  );
  return { record: account.record, change };
}

/** The record with one choice set; `false` is forgotten (the default), so a record left with no choice is `{}`. */
export function withSocial(value: SocialSettingsValue, key: keyof SocialSettingsValue, on: boolean): SocialSettingsValue {
  const next: SocialSettingsValue = { ...value };
  if (on) next[key] = true;
  else delete next[key];
  return next;
}
