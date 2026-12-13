import { describe, expect, it } from 'vitest';
import { type BlueprintProfile } from '@intafaced/contracts';
import { composeCard, type CardSubject } from '../card/compose.js';
import { ATTESTATION_PII_IDENTITY, AttestationSurfaceError, inspectZeroPiiPayload } from './zero-pii.js';

const PROFILE: BlueprintProfile = {
  decisionStyle: 'analytical',
  riskTemperament: 'measured',
  energyRhythm: 'dawn',
  learningMode: 'hands_on',
  crewRole: 'anchor',
  curriculumPath: 'foundations',
  toneRegister: 'direct',
  guardrails: { maxLeverage: 2, dailyLossPromptPct: 5, confirmBeforeMarketOrder: true, copyTradingVisible: false },
};

const SUBJECT: CardSubject = { profile: PROFILE, crewName: 'Iron Meridian', season: 1 };

describe('card / attestation DTO PII sneak', () => {
  it('refuses camel-case phoneNumber, emailAddress, and dateOfBirth the same as phone, email, and birthdate', () => {
    const refused = (field: string, value: string) => {
      const result = inspectZeroPiiPayload({ schemaVersion: 1, kind: 'rank', [field]: value });
      expect(result.ok, field).toBe(false);
      if (!result.ok) expect(result.code, field).toBe(ATTESTATION_PII_IDENTITY);
      const nested = inspectZeroPiiPayload({ cards: [{ [field]: value }] });
      expect(nested.ok, field).toBe(false);
      if (!nested.ok) expect(nested.code, field).toBe(ATTESTATION_PII_IDENTITY);
      expect(() => composeCard({ ...SUBJECT, [field]: value } as CardSubject, 'portrait'), field).toThrow(AttestationSurfaceError);
    };
    refused('phone', '555');
    refused('phoneNumber', '555');
    refused('email', 'a@b.c');
    refused('emailAddress', 'a@b.c');
    refused('birthdate', '1990-01-01');
    refused('dateOfBirth', '1990-01-01');
    expect(inspectZeroPiiPayload({ schemaVersion: 1, kind: 'rank', rank: 'sovereign', season: 1, crewRole: 'anchor' }).ok).toBe(true);
  });
});
