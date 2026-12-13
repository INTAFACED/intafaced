import {
  SOCIAL_SETTINGS_NAMESPACE,
  socialSettingsPreferenceSchema,
  socialSettingsRequestId,
  type SocialSettingsValue,
} from '@intafaced/contracts/social-settings-preferences';
import { useCallback } from 'react';
import { z } from 'zod';
import { useAccountRecord, type AccountRecord, type RecordWrite } from '../../../preferences';
import { useEventListener } from '../../../../shared/outside';

export type { SocialSettingsValue };

const storedSchema = socialSettingsPreferenceSchema.extend({ outcome: z.literal('stored') });
const EMPTY: SocialSettingsValue = {};
const SOCIAL_SETTINGS_CHANGED = 'intafaced:social-settings-changed';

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

export function withSocial(value: SocialSettingsValue, key: keyof SocialSettingsValue, on: boolean): SocialSettingsValue {
  const next: SocialSettingsValue = { ...value };
  if (on) next[key] = true;
  else delete next[key];
  return next;
}
