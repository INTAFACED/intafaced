import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../../session';
import { DeviceApproval } from '../DeviceApproval';
import WayInSheet from './WayInSheet';

const html = (node: React.ReactNode) => renderToString(<SessionProvider>{node}</SessionProvider>);
const SIGN_UP = { email: 'tester@example.test', flowId: 'TEST-flow', ticket: 'TEST-ticket' };

describe('the way in on the app design system (#15110)', () => {
  // Catches: the sign-up sheet falling back to the old kit, or its fields losing the form names FormData reads, so the
  // card posts empty; the journeys read labels and roles, not the scope, the card count or the name attribute.
  it('draws the first card as the app sheet: its card place, its other ways in as rows, one lime key, the field named for the form', () => {
    const page = html(<WayInSheet way={{ step: 'start' }} />);
    expect(page).toContain('data-system="app"');
    expect(page).toContain('data-testid="way-in"');
    expect(page).toContain('Card 1 of 4');
    expect(page.match(/app-key--lime/g)).toHaveLength(1);
    expect(page).toContain('name="identifier"');
    for (const way of ['Use a passkey', 'Connect a wallet', 'Use a password']) expect(page).toContain(way);
    expect(page).not.toContain('lt-button');
  });

  // Catches: an About you field losing the form name FormData reads, or a US person choice dropped, so sign-up posts an
  // empty answer; the journeys find these fields by label, which stays right when the name is gone.
  it('draws About you as card 3 with its named fields, the two US person choices and one lime key', () => {
    const page = html(<WayInSheet way={{ step: 'about', signUp: SIGN_UP }} />);
    expect(page).toContain('data-system="app"');
    expect(page).toContain('Card 3 of 4');
    for (const name of ['legalName', 'dateOfBirth', 'country', 'nationality', 'password']) expect(page).toContain(`name="${name}"`);
    expect(page.match(/name="usPerson"/g)).toHaveLength(2);
    expect(page.match(/app-key--lime/g)).toHaveLength(1);
    expect(page).not.toContain('lt-button');
  });

  // Catches: the new-device card left with no key to press when email delivery is off and no code was mailed; the journeys
  // sign in only with delivery on.
  it('draws the new-device card in the app system: one lime key for the mailed code, and Continue as it when no code was mailed', () => {
    const card = (mailed: boolean) =>
      html(
        <DeviceApproval
          titled
          waiting={{ flowId: 'TEST-flow', secret: 'TEST-secret', expiresAt: '2026-12-12T08:00:00Z', mailed }}
          onSignedIn={() => {}}
          onCancel={() => {}}
        />,
      );
    expect(card(true)).toMatch(/app-key--lime"[^>]*>Approve this device/);
    expect(card(false)).toMatch(/app-key--lime"[^>]*>Continue/);
    for (const page of [card(true), card(false)]) {
      expect(page.match(/app-key--lime/g)).toHaveLength(1);
      expect(page).not.toMatch(/lt-button|lit-button/);
    }
  });
});
