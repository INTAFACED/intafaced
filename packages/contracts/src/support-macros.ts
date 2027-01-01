import { z } from 'zod';

export const SUPPORT_MACRO_PLACEHOLDERS = ['requester.name', 'ticket.id', 'agent.name'] as const;
export type SupportMacroPlaceholder = (typeof SUPPORT_MACRO_PLACEHOLDERS)[number];

const PLACEHOLDER_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function supportMacroPlaceholders(body: string): string[] {
  return [...new Set([...body.matchAll(PLACEHOLDER_RE)].map((m) => m[1]!))];
}

export function supportMacroUnfilled(text: string): SupportMacroPlaceholder[] {
  return supportMacroPlaceholders(text).filter((name): name is SupportMacroPlaceholder =>
    (SUPPORT_MACRO_PLACEHOLDERS as readonly string[]).includes(name),
  );
}
export const SUPPORT_SHORTCODE_MAX = 40;

const title = z.string().trim().min(1).max(80);
const shortcode = z.string().trim().min(1).max(SUPPORT_SHORTCODE_MAX).regex(/^\S+$/u);
