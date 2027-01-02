import { z } from 'zod';
import { isExplicitDevOrTest } from '@intafaced/config';
import type { TelegramTransport } from './desk.js';

const TELEGRAM_API = 'https://api.telegram.org';
const TELEGRAM_LINK = 'https://t.me';
/** Telegram takes no longer text, and refuses the whole message. */
const MOST_CHARACTERS = 4096;
const HEAR_SECONDS = 25;
const REST_AFTER_FAILURE_MS = 5_000;

/** This chat doesn't take us: the person blocked the bot, or the account is gone. */
export class TelegramGone extends Error {}
/** We ask too much. Nothing goes out until then. */
export class TelegramBusy extends Error {
  constructor(readonly waitMs: number) {
    super('Telegram asks us to wait');
  }
}

/** The bot's key stands in every address we call, so another address than Telegram's is only for a test stack. */
export function telegramApi(raw: string | undefined, appEnv: string | undefined): string {
  const api = raw?.trim().replace(/\/$/, '') || TELEGRAM_API;
  if (api !== TELEGRAM_API && !isExplicitDevOrTest(appEnv))
    throw new Error('NOTIFY_TELEGRAM_API may name another address only when APP_ENV is exactly dev or test');
  return api;
}

const Answer = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  parameters: z.object({ retry_after: z.number().positive().optional() }).optional(),
});
const Me = z.object({ username: z.string().min(1).max(64) });
const Updates = z.array(z.object({ update_id: z.number().int() }).passthrough());

export interface TelegramBot extends TelegramTransport {
  name(): Promise<string>;
  /** What came since `after`. It waits up to `HEAR_SECONDS` for something to come. */
  hear(after: number | null, signal: AbortSignal): Promise<readonly { readonly update_id: number }[]>;
}

export function telegramBot(
  token: string | undefined,
  { api = TELEGRAM_API, timeoutMs = 5000, fetcher = fetch }: { api?: string; timeoutMs?: number; fetcher?: typeof fetch } = {},
): TelegramBot | null {
  const key = token?.trim();
  if (!key) return null;
  let name: string | null = null;
  const call = async <T>(
    method: string,
    params: object,
    output: z.ZodType<T>,
    { ms = timeoutMs, signal }: { ms?: number; signal?: AbortSignal } = {},
  ) => {
    const over = AbortSignal.timeout(ms);
    const response = await fetcher(`${api}/bot${key}/${method}`, {
      method: 'POST',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, over]) : over,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    }).catch(() => {
      // The address holds the key, and an error of `fetch` can name the address.
      throw new Error('Telegram did not answer');
    });
    const answer = Answer.safeParse(await response.json().catch(() => null));
    if (response.ok && answer.success && answer.data.ok) return output.parse(answer.data.result);
    if (response.status === 429) throw new TelegramBusy((answer.data?.parameters?.retry_after ?? 5) * 1000);
    // The text is never empty and never too long, so what is refused here is the chat.
    if (method === 'sendMessage' && (response.status === 400 || response.status === 403))
      throw new TelegramGone('this chat does not take us');
    throw new Error(`Telegram did not take ${method} (${response.status})`);
  };
  const whoAmI = async () => (name ??= (await call('getMe', {}, Me)).username);
  return {
    name: whoAmI,
    async send(chatId, text) {
      const words = text.length > MOST_CHARACTERS ? `${text.slice(0, MOST_CHARACTERS - 1)}…` : text;
      await call('sendMessage', { chat_id: chatId, text: words, link_preview_options: { is_disabled: true } }, z.unknown());
    },
    async door(code) {
      return `${api === TELEGRAM_API ? TELEGRAM_LINK : api}/${await whoAmI()}?start=${code}`;
    },
    hear: (after, signal) =>
      call(
        'getUpdates',
        { ...(after === null ? {} : { offset: after + 1 }), timeout: HEAR_SECONDS, allowed_updates: ['message', 'my_chat_member'] },
        Updates,
        { ms: HEAR_SECONDS * 1000 + 10_000, signal },
      ),
  };
}

/** Where no public address is set up for Telegram to call, we ask for what came. One that fails is said, and the next is heard all the same. */
export async function hearTelegram(
  bot: Pick<TelegramBot, 'hear'>,
  take: (update: unknown) => Promise<void>,
  { signal, failed, rest = REST_AFTER_FAILURE_MS }: { signal: AbortSignal; failed: (err: unknown) => void; rest?: number },
): Promise<void> {
  let after: number | null = null;
  while (!signal.aborted) {
    try {
      for (const update of await bot.hear(after, signal)) {
        after = update.update_id;
        await take(update).catch(failed);
      }
    } catch (err) {
      if (signal.aborted) return;
      failed(err);
      await new Promise((resolve) => setTimeout(resolve, err instanceof TelegramBusy ? err.waitMs : rest));
    }
  }
}
