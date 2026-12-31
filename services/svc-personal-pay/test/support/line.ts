import { createServer, request, type Server } from 'node:http';
import { freePort } from '@intafaced/feature-test-kit';

/** The line from people-pay to svc-money, where a question or an answer can get lost, or wait. */
export class Line {
  /** Of these calls the next answer gets lost, after the work was done. */
  losesAnswer: RegExp | null = null;
  /** These calls never get there. */
  isCut: RegExp | null = null;
  /** The next of these calls waits until this is over. */
  holds: { readonly call: RegExp; readonly until: Promise<void> } | null = null;
  private constructor(
    readonly url: string,
    private readonly server: Server,
  ) {}

  static async to(there: string): Promise<Line> {
    const server = createServer((req, res) => {
      const call = req.url ?? '';
      if (line.isCut?.test(call)) return void res.destroy();
      const wait = line.holds?.call.test(call) ? line.holds.until : Promise.resolve();
      if (line.holds?.call.test(call)) line.holds = null;
      const on = request(`${there}${call}`, { method: req.method, headers: req.headers }, (answer) => {
        if (line.losesAnswer?.test(call)) {
          line.losesAnswer = null;
          answer.resume();
          return void res.destroy();
        }
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      on.on('error', () => res.destroy());
      void wait.then(() => req.pipe(on));
    });
    const port = await freePort();
    const line = new Line(`http://127.0.0.1:${port}`, server);
    await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready));
    return line;
  }
  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}
