import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { PasswordResetMail } from './password-reset.js';
import { GATEWAY_MAIL_TRANSPORT, MailTransportRefused, openGatewayMail, type GatewayMailSettings } from './gateway-mail.js';

const LOCAL_MAIL_TRANSPORT = 'local-outbox';
const MAIL_TRANSPORT_REFUSED = 'auth.mail_transport_refused';

export interface IdentityMailBoot {
  readonly appEnv: string | undefined;
  readonly transport: string | undefined;
  readonly outboxPath: string | undefined;
  readonly gateway?: GatewayMailSettings | undefined;
}

export function openIdentityMail(input: IdentityMailBoot, fetchImpl?: typeof fetch): PasswordResetMail | undefined {
  const transport = input.transport?.trim() ?? '';
  if (transport === '') {
    if (input.appEnv === 'staging' || input.appEnv === 'prod' || input.appEnv === 'production') {
      throw new MailTransportRefused('IDENTITY_MAIL_TRANSPORT', `must be ${GATEWAY_MAIL_TRANSPORT} when APP_ENV is ${input.appEnv}`);
    }
    return undefined;
  }
  if (transport === GATEWAY_MAIL_TRANSPORT) {
    const none = { url: undefined, key: undefined, from: undefined, linkBase: undefined, consoleLinkBase: undefined };
    return openGatewayMail(input.gateway ?? none, input.appEnv, fetchImpl);
  }
  if (transport !== LOCAL_MAIL_TRANSPORT) {
    throw new Error(`${MAIL_TRANSPORT_REFUSED}: mail transport is not available`);
  }
  if (input.appEnv !== 'dev' && input.appEnv !== 'test') {
    throw new Error(`${MAIL_TRANSPORT_REFUSED}: local-outbox is allowed only when APP_ENV is exactly dev or test`);
  }
  const outboxPath = input.outboxPath?.trim() ?? '';
  if (!outboxPath || !path.isAbsolute(outboxPath)) {
    throw new Error(`${MAIL_TRANSPORT_REFUSED}: IDENTITY_LOCAL_MAIL_OUTBOX must be an absolute file path`);
  }
  return createLocalOutboxMail(outboxPath);
}

type LocalMailMessage = Parameters<PasswordResetMail['send']>[0];

export function localMailLine(message: LocalMailMessage): string {
  const stamp = message.antiPhishingCode ? ` anti_phishing=${message.antiPhishingCode.replace(/[^A-Za-z0-9]/g, '')}` : '';
  const freeze = message.freezeToken ? ` freeze=freeze/confirm#token=${encodeURIComponent(message.freezeToken)}` : '';
  const purpose = message.purpose ?? 'password-reset';
  const email = message.email.replace(/\s+/g, '');
  return `LOCAL-TEST purpose=${purpose} email=${email} ${mailFieldText(message)}${freeze}${stamp}\n`;
}

export function mailFields(message: LocalMailMessage): ReadonlyArray<readonly [string, string]> {
  const line = localMailLine(message).trimEnd();
  return line
    .split(' ')
    .slice(3)
    .map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), pair.slice(at + 1)] as const;
    });
}

const MAIL_PURPOSE_UNKNOWN = 'auth.mail_purpose_unknown';

function unknownPurpose(purpose: never): never {
  throw new Error(`${MAIL_PURPOSE_UNKNOWN}: no mail is made for purpose ${JSON.stringify(String(purpose)).slice(0, 80)}`);
}

function mailFieldText(message: LocalMailMessage): string {
  const purpose = message.purpose ?? 'password-reset';
  if (purpose === 'password-changed') {
    return `expires=${message.expiresAt.toISOString()} notice=password-changed`;
  }
  if (purpose === 'mfa-reset-started' || purpose === 'self-freeze-lift-asked') {
    return `until=${message.expiresAt.toISOString()} notice=${purpose}`;
  }
  if (purpose === 'factor-changed') {
    const change = (message.detail ?? '').replace(/[^a-z_]/g, '');
    // Until then whoever it was can't go on, and its owner can stop it.
    if (change === 'wallet_recovery_started') return `until=${message.expiresAt.toISOString()} notice=${change}`;
    return `expires=${message.expiresAt.toISOString()} notice=factor-changed change=${change}`;
  }
  if (purpose === 'support-recovery') {
    return `expires=${message.expiresAt.toISOString()} link=recover-account?token=${encodeURIComponent(message.code)}`;
  }
  if (purpose === 'mfa-reset-cancelled' || purpose === 'mfa-reset-completed' || purpose === 'support-recovery-used') {
    return `expires=${message.expiresAt.toISOString()} notice=${purpose}`;
  }
  if (purpose === 'appeal-decided') {
    const outcome = (message.detail ?? '').replace(/[^a-z]/g, '');
    return `expires=${message.expiresAt.toISOString()} notice=appeal-decided outcome=${outcome}`;
  }
  if (purpose === 'email-change-notice') {
    return `expires=${message.expiresAt.toISOString()} notice=address-changed`;
  }
  if (purpose === 'reset-no-account' || purpose === 'handle-recovery-no-account' || purpose === 'login-no-account') {
    return `expires=${message.expiresAt.toISOString()} notice=no-account`;
  }
  if (purpose === 'signup-existing') {
    return `expires=${message.expiresAt.toISOString()} notice=already-registered`;
  }
  if (
    purpose === 'signup-code' ||
    purpose === 'login-code' ||
    purpose === 'new-device-code' ||
    purpose === 'mfa-reset-code' ||
    purpose === 'receive-contact-code'
  ) {
    return `expires=${message.expiresAt.toISOString()} code=${message.code.replace(/\D/g, '')}`;
  }
  if (purpose === 'handle-recovery') {
    return `expires=${message.expiresAt.toISOString()} handle=${(message.handle ?? '').replace(/\s+/g, '')}`;
  }
  if (purpose === 'staff-invite') {
    return `expires=${message.expiresAt.toISOString()} link=staff-welcome?token=${encodeURIComponent(message.code)}`;
  }
  if (purpose === 'support-chat-email') {
    const chat = message.code.replace(/[^A-Za-z0-9-]/g, '');
    const part = (message.detail ?? '').replace(/[^A-Za-z0-9]+/g, '_');
    return `expires=${message.expiresAt.toISOString()} chat=${chat} part=${part} link=support/chat`;
  }
  if (purpose === 'withdraw-address-approval') {
    const detail = (message.detail ?? '').replace(/[^A-Za-z0-9.:,()_-]+/g, '_');
    return `expires=${message.expiresAt.toISOString()} detail=${detail} link=approveAddress?token=${encodeURIComponent(message.code)}`;
  }
  const link =
    purpose === 'email-confirm'
      ? `confirm-email?token=${encodeURIComponent(message.code)}`
      : purpose === 'email-change'
        ? `changeEmail?code=${encodeURIComponent(message.code)}`
        : purpose === 'password-reset'
          ? `completePasswordReset?code=${encodeURIComponent(message.code)}`
          : unknownPurpose(purpose);
  const pin = purpose === 'email-confirm' && message.pin ? ` code=${message.pin.replace(/\D/g, '')}` : '';
  return `expires=${message.expiresAt.toISOString()}${pin} link=${link}`;
}

function createLocalOutboxMail(filePath: string): PasswordResetMail {
  return {
    async send(message) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await appendFile(filePath, localMailLine(message), { mode: 0o600 });
      process.stderr.write(`LOCAL-TEST mail written purpose=${message.purpose ?? 'password-reset'}\n`);
    },
  };
}
