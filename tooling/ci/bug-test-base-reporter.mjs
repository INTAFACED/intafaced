import { inspect } from 'node:util';

function text(value) {
  try {
    return String(value);
  } catch {
    return inspect(value);
  }
}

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
    const { name, file, skip, todo, details } = event.data;
    const cause = details?.error?.cause;
    yield `${JSON.stringify({
      passed: event.type === 'test:pass',
      name,
      file,
      skipped: Boolean(skip || todo),
      error: cause ? errorOf(cause) : null,
    })}\n`;
  }
}
