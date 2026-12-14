// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../session';
import { AuthForm } from '../AuthForm';
import { CodeSignIn } from '../CodeSignIn';
import { ConfirmEmail } from '../ConfirmEmail';
import { DeviceApproval } from '../DeviceApproval';
import { GetBackInCard } from '../GetBackInFrame';
import { MfaReset } from '../MfaReset';
import { PasswordRecovery } from '../PasswordRecovery';
import { RecoveryCodeUsed } from '../RecoveryCodeUsed';
import { SocialSignIn } from '../SocialSignIn';
import WayInSheet from './WayInSheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function renderMarkup(node: React.ReactNode): Promise<string> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<SessionProvider>{node}</SessionProvider>);
  });
  const markup = host.innerHTML;
  await act(async () => {
    root.unmount();
  });
  host.remove();
  return markup;
}

describe('Way-in, /login AuthForm, and /findPwd V2 Bioluminescent Solid focus sheets (project-state decision PR #4930, project-state decision PR #4936)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date('2026-12-14T12:00:00.000Z') });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  // Catches: regressions losing V2 solid focus sheet markers or Obsidian Check done rings across WayInSheet, DeviceApproval, PasswordRecovery, GetBackInCard, and ConfirmEmail (missed by typecheck and existing auth tests).
  it('renders WayInSheet, DeviceApproval, and PasswordRecovery on unified V2 solid focus sheets with Obsidian Check done marks (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    const wayIn = await renderMarkup(<WayInSheet way={{ step: 'start' }} />);
    expect(wayIn).toContain('data-system="app"');
    expect(wayIn).toContain('data-focus-sheet="v2-solid"');
    expect(wayIn).toContain('app-field__in');

    const device = await renderMarkup(
      <DeviceApproval
        waiting={{ flowId: 'f-1', secret: 's-1', expiresAt: '2026-12-14T12:00:00.000Z', mailed: true }}
        onSignedIn={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(device).toContain('data-focus-sheet="v2-solid"');

    const findPwd = await renderMarkup(<PasswordRecovery />);
    expect(findPwd).toContain('data-system="app"');
    expect(findPwd).toContain('data-focus-sheet="v2-solid"');

    const doneCard = await renderMarkup(
      <GetBackInCard title="Done" lede="Password updated." done action={<button type="button">Sign in</button>} />,
    );
    expect(doneCard).toContain('data-focus-sheet="v2-solid"');
    expect(doneCard).toContain('data-obsidian-check="true"');
    expect(doneCard).toContain('app-receipt__mark');

    const confirm = await renderMarkup(<ConfirmEmail />);
    expect(confirm).toContain('data-system="app"');
    expect(confirm).toContain('data-focus-sheet="v2-solid"');
  });

  // Catches: regressions reverting AuthForm, CodeSignIn, SocialSignIn, MfaReset, or RecoveryCodeUsed back to legacy lit chrome or dropping Obsidian Check confirmation markup (missed by behavioral auth tests).
  it('renders AuthForm, CodeSignIn, SocialSignIn, MfaReset, and RecoveryCodeUsed on V2 APP focus sheets without legacy lit chrome (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    const auth = await renderMarkup(<AuthForm register={false} />);
    expect(auth).toContain('data-system="app"');
    expect(auth).toContain('data-focus-sheet="v2-solid"');
    expect(auth).toContain('data-testid="auth-form"');
    expect(auth).toContain('app-field__in');
    expect(auth).not.toMatch(/lit-surface|lt-button/);

    const code = await renderMarkup(<CodeSignIn onLostAuthenticator={() => undefined} />);
    expect(code).toContain('app-field__in');
    expect(code).not.toMatch(/lt-button|lit-button/);

    const social = await renderMarkup(<SocialSignIn />);
    expect(social).toContain('app-key');
    expect(social).not.toMatch(/lt-button|lit-button/);

    const mfa = await renderMarkup(<MfaReset identifier="trader@example.test" onBack={() => undefined} />);
    expect(mfa).toContain('app-field__in');
    expect(mfa).not.toMatch(/lt-button|lit-button/);

    const rec = await renderMarkup(<RecoveryCodeUsed left={4} onContinue={() => undefined} onSecurity={() => undefined} />);
    expect(rec).toContain('data-obsidian-check="true"');
    expect(rec).toContain('app-receipt__mark');
    expect(rec).not.toMatch(/lt-button|lit-button/);
  });
});
