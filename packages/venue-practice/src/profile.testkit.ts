import { Session } from 'node:inspector/promises';
import { writeSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { afterAll, beforeAll } from 'vitest';
export function profiled(name: string) {
  const session = new Session();
  let cpu = process.cpuUsage();
  let wall = 0;
  beforeAll(async () => {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    cpu = process.cpuUsage();
    wall = performance.now();
  });
  afterAll(async () => {
    const used = process.cpuUsage(cpu);
    const took = performance.now() - wall;
    const { profile: p } = await session.post('Profiler.stop');
    session.disconnect();
    const by = new Map(p.nodes.map((n) => [n.id, n]));
    const parent = new Map<number, number>();
    for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const self = new Map<number, number>();
    p.samples!.forEach((s, i) => self.set(s, (self.get(s) ?? 0) + p.timeDeltas![i]!));
    const nm = (id: number) => {
      const f = by.get(id)!.callFrame;
      return `${f.functionName} ${f.url.split('/').slice(-2).join('/')}:${f.lineNumber}`;
    };
    const [S, T] = [new Map<string, number>(), new Map<string, number>()];
    for (const [id, t] of self) {
      S.set(nm(id), (S.get(nm(id)) ?? 0) + t);
      const seen = new Set<string>();
      for (let x: number | undefined = id; x; x = parent.get(x)) seen.add(nm(x));
      for (const k of seen) T.set(k, (T.get(k) ?? 0) + t);
    }
    const top = (m: Map<string, number>, n: number) =>
      [...m]
        .sort((x, y) => y[1] - x[1])
        .slice(0, n)
        .map(([k, v]) => `PROF ${name} ${(v / 1e3).toFixed(0).padStart(6)} ${k}`)
        .join('\n');
    writeSync(
      2,
      `\nPROF ${name} wall ${took.toFixed(0)} user ${used.user / 1e3} sys ${used.system / 1e3} load ${loadavg()} ${cpus().length}x${cpus()[0]!.model}\n${top(S, 25)}\nPROF ${name} --total\n${top(T, 45)}\n`,
    );
  });
}
