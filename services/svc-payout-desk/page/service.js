/** What the service says when it says no, in its own words. */
export class Refused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
/** Nobody has answered, or somebody in front of the service has. */
const away = () => new Refused('offline', 'Our server did not answer. Reload this page to see what happened.');
async function send(method, path, body, headers = {}) {
  const response = await fetch(path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    throw away();
  });
  if (response.ok) return response;
  const { error } = await response.json().catch(() => ({}));
  if (!error) throw away();
  // For a program the server names the field first, like "settings.secondApprover: ".
  throw new Refused(error.code, error.code.endsWith('.input_invalid') ? error.message.replace(/^[\w.[\]]+: /, '') : error.message);
}
const whole = (read) =>
  read.catch(() => {
    throw away();
  });
export const api = async (method, path, body, headers) => whole((await send(method, path, body, headers)).json());
/** A file. */
export const take = async (path, headers) => whole((await send('GET', path, undefined, headers)).blob());
