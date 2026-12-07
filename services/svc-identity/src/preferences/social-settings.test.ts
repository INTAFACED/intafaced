import { describe, expect, it } from 'vitest';
import { socialSettingsRequestId } from '@intafaced/contracts/social-settings-preferences';
import { parseSocialSettings } from './social-settings.js';

// social.settings (intafaced issue 14388): joined Social, and a private profile, kept on the account.

describe('social.settings value', () => {
  it('keeps joined and a private profile, and an empty record', () => {
    expect(parseSocialSettings({ joined: true, privateProfile: false })).toEqual({ joined: true, privateProfile: false });
    expect(parseSocialSettings({})).toEqual({});
  });
  it('names each write by person, version and value', () => {
    expect(socialSettingsRequestId('U1', 3, { joined: true })).toBe('social-settings:u1:3:j-');
    expect(socialSettingsRequestId('U1', 3, { joined: true, privateProfile: true })).not.toBe(
      socialSettingsRequestId('U1', 3, { joined: true }),
    );
  });
});
