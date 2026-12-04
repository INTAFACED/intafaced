/**
 * A node:test reporter for tooling/ci/bug-test-base.mjs: one JSON line per finished test, with its file, name, place, kind and, when
 * it failed, the name and code of the error the test itself threw (node wraps it as `cause`). A file that could not load
 * (a missing module or export) is reported as one failure named after the file, its error node's own "test failed".
 *
 *   node --test --test-reporter=./tooling/ci/bug-test-base-reporter.mjs --test-reporter-destination=<out> <file>
 */
import { inspect } from 'node:util';

/** Any value as text, never throwing: an object with no prototype has no toString for String() to call. */
function text(value) {
  try {
    return String(value);
  } catch {
    return inspect(value);
  }
}

/**
 * The name, code and first message line of the error a test threw. node carries it across from the test's process,
 * and one it cannot copy (an assertion whose actual holds functions, #11944) arrives as a bare object holding only its
 * printed form, `AssertionError [ERR_ASSERTION]: Expected ...`: those are read from that form.
 */
function errorOf(cause) {
  const printed = /^(\w+)(?: \[(\w+)\])?: (.*)$/.exec(inspect(cause).split('\n')[0]);
  const name = typeof cause.name === 'string' ? cause.name : (printed?.[1] ?? 'Error');
  const code = typeof cause.code === 'string' ? cause.code : (printed?.[2] ?? null);
  const message = typeof cause.message === 'string' ? cause.message : (printed?.[3] ?? text(cause));
  return { name, code, message: message.split('\n')[0] };
}

export default async function* bugTestBaseReporter(source) {
  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const { name, file, line, column, skip, todo, details } = event.data;
    const cause = details?.error?.cause;
    yield `${JSON.stringify({
      passed: event.type === 'test:pass',
      name,
      file,
      // Its place and kind (test or suite): a replay credits only the very test that caught the bug (#4322).
      line,
      column,
      type: details?.type ?? null,
      skipped: Boolean(skip || todo),
      error: cause ? errorOf(cause) : null,
    })}\n`;
  }
}
