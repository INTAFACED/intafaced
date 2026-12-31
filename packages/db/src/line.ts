/** What the driver has made of an address: this decides, not the text of the address. */
interface Pool {
  readonly options: { readonly host: readonly string[]; readonly ssl: unknown };
}

const HERE = ['localhost', '127.0.0.1', '::1'];
/** A path is a socket of this machine. Every other name is another machine, also one inside our own network. */
const isHere = (host: string) => HERE.includes(host.toLowerCase()) || host.startsWith('/');
/** `prefer` and `allow` go on without encryption when the server has none, or when somebody on the way says so. */
const isEncrypted = (ssl: unknown) => ssl !== false && !['disable', 'prefer', 'allow'].includes(String(ssl));

/**
 * Every pool of a service is opened as `overSafeLine(postgres(url, ...))`. On this machine the line may be open. To another machine it has to be
 * encrypted, or the service does not start: a pool connects at its first question, so nothing has gone out by then. Whoever wants an open line
 * all the same names the machine in `DATABASE_WITHOUT_ENCRYPTION`, and it is said at every start.
 */
export function overSafeLine<P extends Pool>(pool: P, env: Readonly<Record<string, string | undefined>> = process.env): P {
  const { host, ssl } = pool.options;
  const away = host.filter((h) => !isHere(h));
  if (away.length === 0) return pool;
  if (isEncrypted(ssl)) {
    if (ssl === 'require')
      warn(
        `The line to the database on "${away.join(', ')}" is encrypted, but nobody checks who answers there. \`sslmode=verify-full\` in DATABASE_URL does.`,
      );
    return pool;
  }
  const named = (env.DATABASE_WITHOUT_ENCRYPTION ?? '').split(',').map((name) => name.trim());
  const open = away.filter((h) => !named.includes(h));
  if (open.length > 0)
    throw new Error(
      `This service does not start: its database is on another machine, "${open.join(', ')}", and the line to it is not encrypted. ` +
        `Either switch encryption on: put sslmode=verify-full into DATABASE_URL. Or, if this line may be open on purpose, name exactly this machine: ` +
        `DATABASE_WITHOUT_ENCRYPTION=${away.join(',')}. (A name inside a container network is another machine too.)`,
    );
  warn(`The line to the database on "${away.join(', ')}" is not encrypted. DATABASE_WITHOUT_ENCRYPTION allows it.`);
  return pool;
}

/** For a service that also knows `DATABASE_SSL=true`: encrypted. What the address itself says counts more, because it can ask for a checked line. */
export const sslFor = (address: string, wanted: boolean): { ssl?: 'require' } =>
  wanted && !/[?&]ssl(mode|rootcert)?=/.test(address) ? { ssl: 'require' } : {};

const said = new Set<string>();
/** Once for each process, however many pools it opens. */
function warn(text: string): void {
  if (said.has(text)) return;
  said.add(text);
  process.emitWarning(text);
}
