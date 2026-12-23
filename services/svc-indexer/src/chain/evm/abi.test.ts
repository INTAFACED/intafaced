import { describe, expect, it } from 'vitest';
import { encodeEventTopics, toEventSignature, type AbiEvent } from 'viem';
import { venueAbi, VENUE_TOPICS } from './abi.js';
import { assertSolcPinAgrees, collectSources, computeSourceHash, SUITES, suiteSources } from '../../../scripts/contract-sources.mjs';
import { loadDevVenueArtifact } from '../../../scripts/dev-venue.js';

const artifact = loadDevVenueArtifact();
const compiledEvents = new Map(
  (artifact.abi as readonly AbiEvent[]).filter((entry) => entry.type === 'event').map((entry) => [entry.name, entry]),
);

describe('svc-indexer · the declared venue ABI matches the compiled contract', () => {
  it('every event this adapter decodes exists on the contract', () => {
    for (const declared of venueAbi) {
      expect(compiledEvents.has(declared.name), `${declared.name} is not on DevVenue`).toBe(true);
    }
  });

  it('agrees on the full canonical signature, and therefore on topic0', () => {
    for (const declared of venueAbi) {
      const compiled = compiledEvents.get(declared.name)!;
      expect(toEventSignature(compiled), declared.name).toBe(toEventSignature(declared as AbiEvent));

      const declaredTopic = encodeEventTopics({ abi: venueAbi, eventName: declared.name })[0];
      const compiledTopic = encodeEventTopics({ abi: [compiled], eventName: declared.name })[0];
      expect(compiledTopic, `topic0 for ${declared.name}`).toBe(declaredTopic);
    }
  });

  it('agrees on which inputs are indexed, which topic0 alone would not catch', () => {
    for (const declared of venueAbi) {
      const compiled = compiledEvents.get(declared.name)!;
      expect(
        compiled.inputs.map((i) => [i.name, i.type, i.indexed === true]),
        declared.name,
      ).toEqual(declared.inputs.map((i) => [i.name, i.type, i.indexed === true]));
    }
  });

  it('derives one topic per event, with no collisions', () => {
    expect(VENUE_TOPICS.size).toBe(venueAbi.length);
    expect([...VENUE_TOPICS.values()].sort()).toEqual([...venueAbi.map((e) => e.name)].sort());
  });

  it('exposes no function at all, only events', () => {
    expect(venueAbi.every((entry) => entry.type === 'event')).toBe(true);
  });
});

describe('svc-indexer · the committed artefact matches the source it claims to describe', () => {
  it('re-derives the sourceHash from the tree', () => {
    const all = collectSources();
    for (const suite of SUITES) {
      expect(computeSourceHash(suiteSources(suite, all)), `suite ${suite.name}`).toBe(artifact.sourceHash);
    }
  });

  it('pins the same solc as the shared toolchain, and built this artefact with it', () => {
    const shared = assertSolcPinAgrees();
    expect(artifact.solcVersion).toBe(shared);
  });
});
