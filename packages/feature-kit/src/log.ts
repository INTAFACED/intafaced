import { fieldOf, hostOnly, messageOf } from './unknown.js';

const plainly = (error: unknown) => {
  const causes: string[] = [];
  for (let one = fieldOf(error, 'cause'); one !== undefined && one !== null && causes.length < 5; one = fieldOf(one, 'cause'))
    causes.push(messageOf(one));
  const code = fieldOf(error, 'code');
  return {
    type: error instanceof Error ? error.name : typeof error,
    message: [messageOf(error), ...causes].join(': '),
    stack: error instanceof Error ? hostOnly(error.stack ?? '') : '',
    ...((typeof code === 'string' || typeof code === 'number') && { code }),
  };
};

/** What a service's log keeps of a request and of an error. Everything else that an error carries is left out: what was asked, of whom, and with which words. */
export const logged = {
  req: (req: { readonly method: string; readonly routeOptions?: { readonly url?: string | undefined } }) => ({
    method: req.method,
    route: req.routeOptions?.url,
  }),
  err: plainly,
};

/**
 * The first line of a service. An error that nobody catches ends it, at the start or later, and then Node prints everything the error carries. With this
 * it says no more than the log would, and still ends with 1.
 */
export const endsPlainly = (): void => {
  process.on('uncaughtException', (error: unknown) => {
    const { message, stack } = plainly(error);
    process.stderr.write(stack.includes(message) ? `${stack}\n` : `${message}\n${stack}\n`);
    process.exit(1);
  });
};
