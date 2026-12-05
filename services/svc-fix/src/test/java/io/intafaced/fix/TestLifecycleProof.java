package io.intafaced.fix;

/**
 * A TEST market lifecycle admission proof for the port's tests: matching refuses a submit without one, so the port sends
 * none without it. Its snapshotId is the hash @intafaced/exchange-contract's createMarketLifecycleAdmissionProof
 * computed for this snapshot; src/matching-port-java-record.test.ts parses a body carrying such a proof with matching's
 * submit record.
 */
final class TestLifecycleProof {
    private TestLifecycleProof() {}

    static final String JSON =
            "{\"action\":\"PLACE\",\"decision\":\"ELIGIBLE\",\"checkedAt\":\"2026-08-25T16:00:00.000Z\",\"snapshotId\":\"trade.lifecycle.snapshot:a934c96f1d538289f94b67756c7c5595ff49f20b4523d478444eb4b18db92cba\",\"transitionId\":\"test.transition\",\"evidenceRefs\":[\"test.evidence\"],\"snapshot\":{\"marketId\":\"BTC-USDT\",\"ruleVersion\":\"test.rules.v1\",\"instrumentId\":\"BTC-USDT\",\"instrumentVersion\":\"test.instrument.v1\",\"state\":\"OPEN\",\"reasonCategory\":\"NORMAL\",\"reasonCode\":\"trade.lifecycle.ready\",\"effectiveAt\":\"2026-08-25T16:00:00.000Z\",\"observedAt\":\"2026-08-25T16:00:00.000Z\",\"lastGoodState\":\"OPEN\",\"allowedActions\":[\"PLACE\",\"PLACE_POST_ONLY\"],\"transitionId\":\"test.transition\",\"evidenceRefs\":[\"test.evidence\"]}}";

    static final MatchingSubmitPort.LifecycleProof SOURCE = command -> JSON;
}
