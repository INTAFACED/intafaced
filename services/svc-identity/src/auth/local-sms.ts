import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const LOCAL_SMS_TRANSPORT = 'local-outbox';
const SMS_TRANSPORT_REFUSED = 'auth.sms_transport_refused';

export type SmsPurpose = 'phone-signin-link';

export type SmsTransport = {
  send(message: { readonly phone: string; readonly code: string; readonly expiresAt: Date; readonly purpose: SmsPurpose }): Promise<void>;
};

export interface IdentitySmsBoot {
  readonly appEnv: string | undefined;
  readonly transport: string | undefined;
  readonly outboxPath: string | undefined;
}

export function openIdentitySms(input: IdentitySmsBoot): SmsTransport | undefined {
  const transport = input.transport?.trim() ?? '';
  if (transport === '') return undefined;
  if (transport !== LOCAL_SMS_TRANSPORT) throw new Error(`${SMS_TRANSPORT_REFUSED}: text-message transport is not available`);
  if (input.appEnv !== 'dev' && input.appEnv !== 'test') {
    throw new Error(`${SMS_TRANSPORT_REFUSED}: local-outbox is allowed only when APP_ENV is exactly dev or test`);
  }
  const outboxPath = input.outboxPath?.trim() ?? '';
  if (!outboxPath || !path.isAbsolute(outboxPath)) {
    throw new Error(`${SMS_TRANSPORT_REFUSED}: IDENTITY_LOCAL_SMS_OUTBOX must be an absolute file path`);
  }
  return createLocalOutboxSms(outboxPath);
}

function localSmsLine(message: Parameters<SmsTransport['send']>[0]): string {
  const phone = message.phone.replace(/[^+0-9]/g, '');
  return `LOCAL-TEST purpose=${message.purpose} phone=${phone} expires=${message.expiresAt.toISOString()} code=${message.code.replace(/\D/g, '')}\n`;
}

function createLocalOutboxSms(filePath: string): SmsTransport {
  return {
    async send(message) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await appendFile(filePath, localSmsLine(message), { mode: 0o600 });
      process.stderr.write(`LOCAL-TEST text written purpose=${message.purpose}\n`);
    },
  };
}
