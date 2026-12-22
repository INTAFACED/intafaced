import type { ToolId } from '../../../charts';
import { deskKeysOn, keyActionOf, type DeskKeys, type KeyEvent } from './desk-keys';
import { MODIFIERS } from './modifier-keys';

export const QUICK_TOOLS = [
  { tool: 'trend', code: 'KeyT' },
  { tool: 'horizontal', code: 'KeyH' },
  { tool: 'ray', code: 'KeyJ' },
  { tool: 'rectangle', code: 'KeyR' },
  { tool: 'fib', code: 'KeyF' },
] as const satisfies ReadonlyArray<{ tool: ToolId; code: string }>;

const isQuick = (tool: ToolId) => QUICK_TOOLS.some((one) => one.tool === tool);
export const slowTools = (tools: readonly ToolId[]): ToolId[] => tools.filter((tool) => !isQuick(tool));

export const quickKeyWords = (code: string): string => `${MODIFIERS.alt} ${code.replace('Key', '')}`;

export function drawingToolOf(e: KeyEvent, keys: DeskKeys | undefined): ToolId | null {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.repeat || !deskKeysOn()) return null;
  if (keyActionOf(e, keys, null)) return null;
  return QUICK_TOOLS.find((one) => one.code === e.code)?.tool ?? null;
}
