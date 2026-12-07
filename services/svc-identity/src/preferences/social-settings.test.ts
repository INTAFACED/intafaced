import { describe, expect, it } from 'vitest';
import { socialSettingsPreferenceSchema, socialSettingsRequestId } from '@intafaced/contracts/social-settings-preferences';
import { PREFERENCE_NAMESPACES } from './preferences.js';
import { SOCIAL_SETTINGS_NAMESPACE, parseSocialSettings } from './social-settings.js';

// social.settings (intafaced issue 14388): joined Social, and a private profile, kept on the account.

describe('social.settings value', () => {
  it('keeps joined and a private profile, and an empty record', () => {
    expect(parseSocialSettings({ joined: true, privateProfile: false })).toEqual({ joined: true, privateProfile: false });
    expect(parseSocialSettings({})).toEqual({});
  });
  it('refuses an unknown field, a wrong type and a non-object', () => {
    for (const bad of [{ joined: 'yes' }, { handle: 'me' }, [], 'joined', null, { privateProfile: 1 }])
      expect(() => parseSocialSettings(bad), JSON.stringify(bad)).toThrow('identity.preferences_value_invalid');
  });
  it('is a namespace the door stores, and the reply shape the customer app reads', () => {
    expect(PREFERENCE_NAMESPACES).toContain(SOCIAL_SETTINGS_NAMESPACE);
    expect(socialSettingsPreferenceSchema.parse({ namespace: 'social.settings', version: 1, value: { joined: true } }).value).toEqual({
      joined: true,
    });
  });
  it('names each write by person, version and value', () => {
    expect(socialSettingsRequestId('U1', 3, { joined: true })).toBe('social-settings:u1:3:j-');
    expect(socialSettingsRequestId('U1', 3, { joined: true, privateProfile: true })).not.toBe(
      socialSettingsRequestId('U1', 3, { joined: true }),
    );
  });
});
