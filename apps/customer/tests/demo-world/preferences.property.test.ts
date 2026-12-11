import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { DEMO_NOW, RECORDING, demoAnswer } from './index.mjs';

// The demo world stands in for svc-identity's preferences.get: a read answers the record of the namespace asked, never
// another namespace's record, and a namespace the recording never stored reads as nothing stored (version 0, no value).

type Answer = { status: number; json?: { result?: { data?: { namespace?: unknown; version?: unknown; value?: unknown } } } } | null;

const GET = '/api/identity/trpc/preferences.get';
const recordedNamespaces = Object.keys(RECORDING.trpc as Record<string, unknown>)
  .filter((k) => k.startsWith(`GET ${GET}?`))
  .map((k) => JSON.parse(new URL(k.slice(4), 'http://x').searchParams.get('input') ?? '{}').namespace as unknown)
  .filter((n): n is string => typeof n === 'string');

const segment = fc.stringMatching(/^[a-z][a-zA-Z0-9-]{0,11}$/);
const namespace = fc.oneof(
  fc.constantFrom(...recordedNamespaces, 'trade.desk.layouts', 'trade.desk.settings', 'trade.watchlists', 'charts.templates'),
  fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('.')),
);

const read = (ns: string): Answer =>
  demoAnswer(`http://x${GET}?${new URLSearchParams({ input: JSON.stringify({ namespace: ns }) })}`, 'GET', null, {
    signedIn: true,
    now: DEMO_NOW,
  }) as Answer;

describe('the demo world answers preferences.get', () => {
  // Catches: the demo world falling back to "the same procedure with other input" for an account record, so a read of
  // one namespace (the desk's layouts, say) gets another's (ui.view's) and the desk shows its "could not be loaded"
  // notice in every browser test. Types and lint see only a well-formed answer, and an example case pins the few
  // namespaces it names; this draws any namespace, recorded or not.
  it('with the record of the namespace asked, and nothing stored for a namespace never recorded', () => {
    fc.assert(
      fc.property(namespace, (ns) => {
        const answer = read(ns);
        expect(answer?.status).toBe(200);
        const data = answer?.json?.result?.data;
        expect(data?.namespace).toBe(ns);
        if (!recordedNamespaces.includes(ns)) expect({ version: data?.version, value: data?.value }).toEqual({ version: 0, value: null });
      }),
      { numRuns: 200, includeErrorInReport: true },
    );
  });
});
