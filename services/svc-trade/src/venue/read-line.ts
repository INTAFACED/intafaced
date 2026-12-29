import http from 'node:http';

/** What a reader needs of an answer. A `Response` is one too. */
export interface ReadAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: { get(name: string): string | null };
  readonly body?: { cancel(): Promise<void> } | null;
  text(): Promise<string>;
}

export interface ReadQuestion {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
}

/** The venue closes a line that has been silent for 5 s. It is given up before that, so no question meets a closed one. */
const line = new http.Agent({ keepAlive: true, timeout: 4_000 });

/**
 * One question to a venue beside us and its whole answer. An open screen asks many of them every second, and `fetch` takes three
 * times the work for each. For reads only: `fetch` still carries whatever changes something, and every https address.
 */
export function askOverOpenLine(url: URL, question: ReadQuestion): Promise<ReadAnswer> {
  const { method, headers, body, signal } = question;
  if (url.protocol !== 'http:') return fetch(url, question);
  return new Promise((resolve, reject) => {
    // Whatever breaks after the time is up broke because it was up.
    const lost = (error: Error) => reject(signal.aborted ? signal.reason : error);
    const asked = http.request(
      url,
      { method, agent: line, signal, headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) } },
      (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('error', lost);
        answer.on('end', () => {
          const status = answer.statusCode ?? 0;
          const said = answer.headers;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: {
              get: (name) => {
                const value = said[name];
                return value === undefined ? null : String(value);
              },
            },
            text: async () => (parts.length === 1 && parts[0] !== undefined ? parts[0] : Buffer.concat(parts)).toString('utf8'),
          });
        });
      },
    );
    asked.on('error', lost);
    asked.end(body);
  });
}
