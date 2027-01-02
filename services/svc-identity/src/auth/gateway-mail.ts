import type { MailPurpose, PasswordResetMail } from './password-reset.js';
import { mailFields } from './local-mail.js';

export const GATEWAY_MAIL_TRANSPORT = 'http-gateway';

export class MailTransportRefused extends Error {
  readonly code = 'auth.mail_transport_refused';
  constructor(
    readonly setting: string,
    detail: string,
  ) {
    super(`auth.mail_transport_refused: ${setting} ${detail}`);
    this.name = 'MailTransportRefused';
  }
}

export interface GatewayMailSettings {
  readonly url: string | undefined;
  readonly key: string | undefined;
  readonly from: string | undefined;
  readonly linkBase: string | undefined;
  readonly consoleLinkBase: string | undefined;
}

function addressOf(setting: string, value: string | undefined, local: boolean): URL {
  const raw = value?.trim() ?? '';
  if (raw === '') throw new MailTransportRefused(setting, 'must be set when IDENTITY_MAIL_TRANSPORT is http-gateway');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MailTransportRefused(setting, 'must be an absolute URL');
  }
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new MailTransportRefused(setting, 'must be an https URL');
  }
  if (url.username || url.password) throw new MailTransportRefused(setting, 'must not carry a user or password');
  return url;
}

/** Every purpose has one: it is all that somebody sees of a warning before they open it. */
const SUBJECTS: Readonly<Record<MailPurpose, string>> = {
  'password-reset': 'Reset your INTAFACED password',
  'password-changed': 'Your INTAFACED password was changed',
  'email-confirm': 'Confirm your email for INTAFACED',
  'email-change': 'Confirm your new INTAFACED email',
  'email-change-notice': 'The email on your INTAFACED account changed',
  'signup-code': 'Your INTAFACED sign-up code',
  'signup-existing': 'Someone tried to sign up with your email',
  'login-code': 'Your INTAFACED sign-in code',
  'new-device-code': 'Confirm a new device on INTAFACED',
  'mfa-reset-code': 'Your INTAFACED second-step reset code',
  'mfa-reset-started': 'Someone asked to remove the second step from your INTAFACED account',
  'mfa-reset-cancelled': 'The second step stays on your INTAFACED account',
  'mfa-reset-completed': 'The second step was removed from your INTAFACED account',
  'support-recovery-used': 'The recovery link for your INTAFACED account was used',
  'reset-no-account': 'No INTAFACED account uses this email',
  'handle-recovery-no-account': 'No INTAFACED account uses this email',
  'login-no-account': 'No INTAFACED account uses this email',
  'receive-contact-code': 'Your INTAFACED confirmation code',
  'handle-recovery': 'Your INTAFACED username',
  'staff-invite': 'Your INTAFACED console invitation',
  'support-recovery': 'Recover your INTAFACED account',
  'support-chat-email': 'Your INTAFACED support chat',
  'withdraw-address-approval': 'Approve a new INTAFACED withdrawal address',
  'factor-changed': 'A sign-in method on your INTAFACED account changed',
  'appeal-decided': 'Your INTAFACED appeal was decided',
  'self-freeze-lift-asked': 'Someone asked to reactivate your frozen INTAFACED account',
};

/** What a change of a way in is, where its own name says more than that one changed. */
const CHANGED_SUBJECTS: Readonly<Record<string, string>> = {
  wallet_recovery_started: 'Someone asked to open your INTAFACED wallet with a new passkey',
  wallet_recovery_stopped: 'Nobody gets a new passkey for your INTAFACED wallet',
  wallet_recovery_done: 'The code for your INTAFACED wallet was used: a new passkey can open it now',
};

const LABELS: Readonly<Record<string, string>> = {
  code: 'Your code',
  link: 'Open',
  freeze: 'This was not me — freeze my account',
  expires: 'Valid until',
  until: 'Completes at',
  handle: 'Your username',
  anti_phishing: 'Your anti-phishing code',
};

const LIFT_ASKED_LABELS: Readonly<Record<string, string>> = {
  freeze: 'This was not me — cancel the request and keep my account frozen',
  until: 'Can be reactivated from',
};

const WORDS_FIELDS: ReadonlySet<string> = new Set(['change', 'detail', 'part', 'outcome', 'notice']);

type Message = Parameters<PasswordResetMail['send']>[0];

/** The mails that stand between somebody and the app, for whoever reads it in Spanish. Every other mail is English. */
const SPANISH: Readonly<Record<string, readonly [subject: string, first: string]>> = {
  'signup-code': ['Tu código de registro de INTAFACED', 'Escribe este código en INTAFACED para verificar tu correo.'],
  'login-code': ['Tu código de acceso a INTAFACED', 'Escribe este código en INTAFACED para iniciar sesión.'],
};
const utc = (value: string): string => value.replace('T', ' ').replace(/(\.000)?Z$/, ' UTC');
function inSpanish(message: Message, [subject, first]: readonly [string, string]): { subject: string; text: string } {
  const fields = new Map(mailFields(message)),
    stamp = fields.get('anti_phishing');
  return {
    subject,
    text: `${[
      first,
      `Caduca: ${utc(fields.get('expires') ?? '')}`,
      `Código de verificación: ${message.code}`,
      ...(stamp ? [`Tu código antiphishing: ${stamp}`] : []),
      'No compartas nunca este código.',
    ].join('\n')}\n\nSi no pediste este código, ignora este correo.\n`,
  };
}

export function gatewayMailContent(
  message: Message,
  links: { readonly app: URL; readonly console: URL | undefined },
): { subject: string; text: string } {
  const purpose = message.purpose ?? 'password-reset';
  const spanish = message.lang === 'es' ? SPANISH[purpose] : undefined;
  if (spanish) return inSpanish(message, spanish);
  const subject = (purpose === 'factor-changed' && CHANGED_SUBJECTS[message.detail ?? '']) || SUBJECTS[purpose];
  const labels = purpose === 'self-freeze-lift-asked' ? { ...LABELS, ...LIFT_ASKED_LABELS } : LABELS;
  const verification = purpose === 'signup-code' || purpose === 'login-code' || purpose === 'new-device-code';
  const ending = message.freezeToken
    ? 'If this was you, you can ignore this mail. If it was not, open the link above.'
    : verification
      ? 'If you didn’t request this code, ignore this email.'
      : 'If you did not ask for this, you can ignore this mail.';
  const lines = mailFields(message).map(([name, value]) => {
    if (name === 'link' || name === 'freeze') {
      const base = purpose === 'staff-invite' && name === 'link' ? links.console : links.app;
      if (!base) throw new MailTransportRefused('IDENTITY_MAIL_CONSOLE_LINK_BASE', 'must be set to send a staff invite');
      return `${labels[name]}: ${new URL(value, base.href.endsWith('/') ? base : `${base.href}/`).href}`;
    }
    if (verification && name === 'expires') return `Expires: ${utc(value)}`;
    if (verification && name === 'code') return `Verification code: ${value}`;
    const shown = WORDS_FIELDS.has(name) ? value.replace(/_/g, ' ') : value;
    return `${labels[name] ?? name.replace(/_/g, ' ')}: ${shown}`;
  });
  if (verification) {
    const action = purpose === 'signup-code' ? 'verify your email' : purpose === 'login-code' ? 'sign in' : 'approve this device';
    lines.unshift(`Enter this code on INTAFACED to ${action}.`);
    lines.push('Never share this code.');
  }
  return { subject, text: `${lines.join('\n')}\n\n${ending}\n` };
}

export function openGatewayMail(
  settings: GatewayMailSettings,
  appEnv: string | undefined,
  fetchImpl: typeof fetch = fetch,
): PasswordResetMail {
  const local = appEnv === 'dev' || appEnv === 'test';
  const url = addressOf('IDENTITY_MAIL_GATEWAY_URL', settings.url, local);
  const key = settings.key?.trim() ?? '';
  if (key === '') throw new MailTransportRefused('IDENTITY_MAIL_GATEWAY_KEY', 'must be set when IDENTITY_MAIL_TRANSPORT is http-gateway');
  const from = settings.from?.trim() ?? '';
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) {
    throw new MailTransportRefused('IDENTITY_MAIL_FROM', 'must be one sending address');
  }
  const links = {
    app: addressOf('IDENTITY_MAIL_LINK_BASE', settings.linkBase, local),
    console: settings.consoleLinkBase?.trim() ? addressOf('IDENTITY_MAIL_CONSOLE_LINK_BASE', settings.consoleLinkBase, local) : undefined,
  };
  return {
    async send(message) {
      const { subject, text } = gatewayMailContent(message, links);
      const to = message.email.replace(/\s+/g, '');
      let status: number;
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
          body: JSON.stringify({ from, to, subject, text }),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        status = res.status;
        await res.body?.cancel().catch(() => undefined);
      } catch (err) {
        const why = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : 'could not be reached';
        throw new Error(`auth.mail_gateway_failed: the mail gateway ${why}`);
      }
      if (status < 200 || status >= 300) throw new Error(`auth.mail_gateway_failed: the mail gateway answered ${status}`);
    },
  };
}
