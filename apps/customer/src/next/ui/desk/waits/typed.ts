import type { WaitLook } from '../../../plug/waits.ts';
import type { Draft } from '../../../plug.ts';
import { Slot } from '../chart/loop.ts';
/** The waiting order that is being typed in ⌘K, so that the chart behind it can already show its line. */
/** The trade in the ticket: “What can hurt me?” counts it in. */
export const ticketDraft = new Slot<Draft | null>(null);
export const typedWait = new Slot<WaitLook | null>(null);
