import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/** What becomes of one question on the way. `before`: it never gets there. `after`: it does, and its answer gets lost. */
export type Lost = 'before' | 'after';

/** The line between one service and another that it asks. It changes nothing in what is said, and a scene can have it lose something. */
export class ServiceLine {
  /** What becomes of this one, once it says so. */
  meets: ((path: string) => Lost | null | Promise<Lost | null>) | null = null;
  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {}

  static async open(to: string): Promise<ServiceLine> {
    const server = createServer((req, res) => void line.carries(to, req, res).catch(() => res.destroy()));
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    const at = server.address();
    if (at === null || typeof at === 'string') throw new Error('the line between two services has no port');
    const line = new ServiceLine(server, `http://127.0.0.1:${at.port}`);
    return line;
  }
  private async carries(to: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const lost = (await this.meets?.(req.url ?? '/')) ?? null;
    if (lost === 'before') return void res.destroy();
    const on = request(new URL(req.url ?? '/', to), { method: req.method, headers: req.headers }, (answer) => {
      if (lost === 'after') return void answer.resume().on('end', () => res.destroy());
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.on('error', () => res.destroy()).pipe(res);
    });
    // Nobody is there, or its power goes while it answers: whoever asked hears nothing, as without this line.
    on.on('error', () => res.destroy());
    // Who asked has gone away.
    res.on('close', () => void (res.writableEnded || lost !== null || on.destroy()));
    req.pipe(on);
  }
  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}
