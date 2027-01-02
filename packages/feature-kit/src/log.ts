import { fieldOf, hostOnly, messageOf } from './unknown.js';

const plainly = (error: unknown) => {
  const causes: string[] = [];
  for (let one = fieldOf(error, 'cause'); one !== undefined && one !== null && causes.length < 5; one = fieldOf(one, 'cause'))
    causes.push(messageOf(one));
  const code = fieldOf(error, 'code');
  // Some services hand over the parts of an error that may be read, as an object of its own.
  const [name, message, stack] = ['name', 'message', 'stack'].map((part) => fieldOf(error, part));
  return {
    type: typeof name === 'string' ? name : typeof error,
    message: [typeof message === 'string' ? hostOnly(message) : messageOf(error), ...causes].join(': '),
    stack: typeof stack === 'string' ? hostOnly(stack) : '',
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
  if (!process.listeners('uncaughtException').includes(ends)) process.on('uncaughtException', ends);
};
const ends = (error: unknown): void => {
  const { message, stack } = plainly(error);
  process.stderr.write(stack.includes(message) ? `${stack}\n` : `${message}\n${stack}\n`);
  process.exit(1);
};

/** One line for whoever writes past the service's log. Every text in it names an address by its host alone. */
export const logLine = (fields: object): string =>
  `${JSON.stringify(fields, (_key, value: unknown) => (typeof value === 'string' ? hostOnly(value) : value))}\n`;
