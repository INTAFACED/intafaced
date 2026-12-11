import { type SupportChatMessage } from '@intafaced/contracts/support-chat';

export function newChatKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function mergeMessages(held: readonly SupportChatMessage[], read: readonly SupportChatMessage[]): SupportChatMessage[] {
  const bySeq = new Map(held.map((m) => [m.seq, m]));
  for (const m of read) bySeq.set(m.seq, m);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export function chatRefusalCode(message: string, code?: string): string | null {
  return /\bsupport(?:\.[a-z0-9_]+)+|\bvendor\.email\b/.exec(message)?.[0] ?? code ?? null;
}

const CHAT_SLOT = 'intafaced.support.chat.v1';
export type KeptChat = { clientKey: string; sessionId: string; accessToken: string };
export function readKeptChat(): KeptChat | null {
  try {
    const raw = sessionStorage.getItem(CHAT_SLOT);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<KeptChat>;
    return typeof value.clientKey === 'string' && typeof value.sessionId === 'string' && typeof value.accessToken === 'string'
      ? (value as KeptChat)
      : null;
  } catch {
    return null;
  }
}
export function keepChat(chat: KeptChat | null): void {
  try {
    if (chat) sessionStorage.setItem(CHAT_SLOT, JSON.stringify(chat));
    else sessionStorage.removeItem(CHAT_SLOT);
  } catch {
  }
}
