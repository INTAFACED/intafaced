import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcedureRecord } from './procedure.js';

export function refusalCoverage(records: readonly ProcedureRecord[], ceilingFile: string) {
  let dir: string | undefined;
  return {
    setup() {
      if (
        process.env.PROCEDURE_REFUSALS_CHECK !== '1' ||
        process.argv.some((arg) => arg.startsWith('--shard')) ||
        Boolean(process.env.INTAFACED_VITEST_SHARD?.trim())
      )
        return;
      dir = mkdtempSync(join(tmpdir(), 'refusals-'));
      process.env.PROCEDURE_REFUSALS_SEEN = dir;
    },
    teardown() {
      const seenDir = dir;
      if (seenDir === undefined) return;
      const seen = new Set(
        readdirSync(seenDir).flatMap((file) =>
          readFileSync(join(seenDir, file), 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split('\t').slice(0, 2).join(' ')),
        ),
      );
      rmSync(seenDir, { recursive: true, force: true });
      const ceilingJson: { unproduced: string[] } = JSON.parse(readFileSync(ceilingFile, 'utf8'));
      const ceiling = new Set(ceilingJson.unproduced);
      const listed = records.flatMap((r) => Object.keys(r.refusals).map((code) => `${r.name} ${code}`));
      const missing = listed.filter((pair) => !seen.has(pair) && !ceiling.has(pair));
      const nowProduced = [...ceiling].filter((pair) => seen.has(pair));
      const stale = [...ceiling].filter((pair) => !listed.includes(pair));
      if (nowProduced.length > 0)
        process.stderr.write(`now produced by a test, delete from ${ceilingFile}:\n  ${nowProduced.join('\n  ')}\n`);
      if (missing.length > 0 || stale.length > 0) {
        process.exitCode = 1;
        process.stderr.write(
          `${[
            ...(missing.length > 0
              ? [`listed refusals no test produces through the mounted route (add a test that does):\n  ${missing.join('\n  ')}`]
              : []),
            ...(stale.length > 0 ? [`${ceilingFile} names refusals no record lists (delete them):\n  ${stale.join('\n  ')}`] : []),
          ].join('\n')}\n`,
        );
      }
    },
  };
}
