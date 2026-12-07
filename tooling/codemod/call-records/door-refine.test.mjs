// A door's `.refine` written with no message (door-refine.mjs), on planted inputs: the door's name for it is read from
// its recorder, names the record's check, finds the sample that check alone refuses, and holds the record to the door.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const REFINE = '(.refine/.superRefine (a TypeScript predicate the export drops))';

// svc-bank's last calls by name (weed project-state#3724): each shape below left a record by hand until the step read it.

test('portable: a refine on the schema a .pipe starts from is named, and a shape built from a closed list of keys is followed', async () => {
  const { plan } = await import('./portable.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'call-records-pipe-'));
  const record = join(dir, 'bank-procedures.ts');
  const placeholder = "samples: [{ verdict: 'accept', input: {} }, { verdict: 'refuse', input: 42 }]";
  writeFileSync(
    record,
    [
      "import { z } from 'zod';",
      "const plainWords = z.string().refine((value) => ![...value].some((c) => c < ' '), 'text has a control character');",
      "const KEYS = ['programme', 'fees'] as const;",
      'const setting = z.object({ value: z.unknown(), version: z.number() }).nullable();',
      'const settings = z.object(Object.fromEntries(KEYS.map((k) => [k, setting])) as Record<(typeof KEYS)[number], typeof setting>);',
      `export const N = defineProcedure({ name: 'bank.note', input: z.object({ text: plainWords.pipe(z.string().max(500)).optional() }), output: NO_INPUT, ${placeholder} });`,
      `export const D = defineProcedure({ name: 'bank.desk', input: NO_INPUT, output: z.object({ settings }), ${placeholder} });`,
      // What it pipes into carries its own refine: which one the export means is not known, so it is left.
      `export const P = defineProcedure({ name: 'bank.both', input: z.object({ text: plainWords.pipe(z.string().refine((v) => v !== 'no', 'not no')) }), output: NO_INPUT, ${placeholder} });`,
      '',
    ].join('\n'),
  );
  const skipped = {
    note: `bank.note.input cannot be exported without losing meaning: input.text ${REFINE}`,
    desk: 'bank.desk.output cannot be exported without losing meaning: bank.desk.output.settings.fees.value (z.unknown (no shape: accepts anything))',
    both: `bank.both.input cannot be exported without losing meaning: input.text ${REFINE}`,
  };
  const { edits, left } = plan(skipped, [record], { door: true, doorNames: new Map() });
  const texts = [...edits.get(record).edits.values()].map((e) => e.text);
  assert.ok(
    texts.includes(', checks: { plain_words_holds: { at: "input.text", says: "text has a control character" } }'),
    texts.join('\n'),
  );
  assert.ok(texts.includes('jsonValueSchema.optional().nonoptional()'), texts.join('\n'));
  assert.deepEqual(left, [{ record: 'bank.both', at: 'input.text', why: "its refinement is not a .refine written in the schema's chain" }]);
});
