package io.intafaced.fix;

import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The market lifecycle admission proof for one FIX order, from svc-trade, the lifecycle owner
 * ({@code TRADE_LIFECYCLE_ADMISSION_PROOF}, {@code POST /internal/market-lifecycle/admission-proof} in
 * packages/exchange-contract). svc-trade runs the same gate its own placement runs: an ELIGIBLE proof comes back as is,
 * and a refusal (a halted market is {@code trade.market_halted}) is thrown by its own code. Nothing is cached or made up:
 * every order asks, and any answer that is not a proof for the market svc-trade named refuses the order.
 */
public final class TradeLifecycleProof implements MatchingSubmitPort.LifecycleProof {
    public static final String TRADE_URL_ENV = "TRADE_URL";
    public static final String AUDIENCE = "svc-trade";
    public static final String PATH = "/internal/market-lifecycle/admission-proof";

    private final String tradeBaseUrl;
    private final String internalServiceSecret;
    private final ServiceKeys.Outbound outbound;
    private final MatchingSubmitPort.Transport transport;

    public TradeLifecycleProof(
            String tradeBaseUrl,
            String internalServiceSecret,
            ServiceKeys.Outbound outbound,
            MatchingSubmitPort.Transport transport) {
        this.tradeBaseUrl = tradeBaseUrl;
        this.internalServiceSecret = internalServiceSecret;
        this.outbound = outbound;
        this.transport = transport;
    }

    @Override
    public String json(MatchingOrderCommand command) {
        String base = tradeBaseUrl == null ? "" : tradeBaseUrl.trim().replaceAll("/$", "");
        if (base.isEmpty()) {
            throw new Refused(
                    "matching_lifecycle_proof_unavailable",
                    "TRADE_URL is blank; svc-fix has no market lifecycle owner to ask and does not invent a proof");
        }
        // FIX order entry maps no post-only time in force, so every order asks for PLACE.
        String body = "{\"symbol\":" + Json.string(command.symbol) + ",\"action\":\"PLACE\""
                + ",\"orderType\":" + Json.string(command.ordType) + "}";
        String url = base + PATH;
        Map<String, String> headers = new LinkedHashMap<>();
        boolean keypairOnly = outbound != null && outbound.keypairOnly();
        if (outbound != null) {
            headers.putAll(outbound.signer().headers(AUDIENCE, "POST", URI.create(url).getRawPath(), body, MatchingSubmitPort.CONTENT_TYPE_JSON));
        }
        if (!keypairOnly) {
            headers.putAll(ServiceAuth.headersForBody(internalServiceSecret == null ? "" : internalServiceSecret, body));
        }
        MatchingSubmitPort.Transport.Response response;
        try {
            response = transport.post(url, body, headers);
        } catch (Exception e) {
            String detail = e.getMessage() == null ? "unknown" : e.getMessage();
            throw new Refused(
                    "matching_lifecycle_proof_unavailable",
                    "svc-trade lifecycle proof unreachable: " + detail + "; svc-fix does not invent a proof");
        }
        if (response.status() < 200 || response.status() >= 300) {
            String code = Json.unquote(Json.member(response.body(), "code"));
            String message = Json.unquote(Json.member(response.body(), "message"));
            if (code != null && code.startsWith("trade.")) {
                throw new Refused(code, message == null || message.isBlank() ? code : message);
            }
            throw new Refused(
                    "matching_lifecycle_proof_unavailable",
                    "svc-trade answered " + response.status() + " with no lifecycle refusal code; svc-fix does not invent a proof");
        }
        String marketId = Json.unquote(Json.member(response.body(), "marketId"));
        String proof = Json.member(response.body(), "proof");
        String proofMarket = Json.unquote(Json.member(Json.member(proof, "snapshot"), "marketId"));
        if (marketId == null || marketId.isEmpty() || proof == null || !marketId.equals(proofMarket)) {
            throw new Refused(
                    "matching_lifecycle_proof_unavailable",
                    "svc-trade's answer is not a lifecycle proof for the market it named; svc-fix does not send it");
        }
        return proof;
    }
}
