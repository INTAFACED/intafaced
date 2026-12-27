import { fieldOf } from '@intafaced/feature-kit';
import type { Context } from './context.js';
import { ownDesk } from './domain/desks.js';
import { statement } from './domain/statement.js';
import { Refusal } from './errors.js';
import { onBehalfOf } from './venue/client.js';

/**
 * For the tests of the statement's sums: they have to see every trade that it is made of, and no answer over the network holds those any more.
 * So only the program that has started this one can ask, over Node's channel between the two (`stdio: 'ipc'`). Where nobody opened such a
 * channel, as systemd, Docker and the beta do not, there is nothing here, and no address or setting that could open it.
 */
export function answerParent(ctx: Context): void {
  if (process.channel === undefined) return;
  // It alone keeps no process alive.
  process.channel.unref();
  process.on('message', (asked: unknown) => {
    const text = (name: string): string | undefined => {
      const value = fieldOf(asked, name);
      return typeof value === 'string' ? value : undefined;
    };
    const [id, leader, deskId] = [text('id'), text('leader'), text('deskId')];
    if (id === undefined || leader === undefined || deskId === undefined) return;
    onBehalfOf({ lane: 'person', account: leader }, async () =>
      statement(ctx, await ownDesk(ctx, leader, deskId), { from: text('from'), to: text('to'), version: text('version') }),
    ).then(
      (view) => process.send?.({ id, view }),
      (error: unknown) =>
        process.send?.({
          id,
          refused:
            error instanceof Refusal
              ? { status: error.status, code: error.code, message: error.message, details: error.details }
              : { status: 500, code: 'internal', message: String(error) },
        }),
    );
  });
}

/**
 * Says to the program that started this one that it is this one that listens. An answer on the port doesn't say that: a service of somebody else
 * may have taken it first. Where there is no such channel, nothing is said.
 */
export function tellParentItListens(): void {
  if (process.connected) process.send?.({ listening: true });
}
