import { fieldOf, hostOnly, messageOf } from './unknown.js';

/** What a service's log keeps of a request and of an error. Everything else that an error carries is left out: what was asked, of whom, and with which words. */
export const logged = {
  req: (req: { readonly method: string; readonly routeOptions?: { readonly url?: string | undefined } }) => ({
    method: req.method,
    route: req.routeOptions?.url,
  }),
  err: (error: unknown) => {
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
  },
};

/** A start that fails ends the service, and then Node prints the whole error. So it says no more than the log would. */
export const started = <T>(start: Promise<T>): Promise<T> =>
  start.catch((error: unknown) => {
    const { message, stack } = logged.err(error);
    const plain = new Error(message);
    plain.stack = stack || message;
    throw plain;
  });
