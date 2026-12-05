package io.intafaced.fix;

import java.util.Map;

/**
 * Test-only entry point for src/matching-port-java-lifecycle.test.ts: builds the port exactly as the live acceptor does
 * ({@link MatchingSubmitPort#fromEnv}, real HTTP) and submits one NewOrderSingle. FIX_TEST_SYMBOL, FIX_TEST_TIF and
 * FIX_TEST_ORD_TYPE set the order. Prints the ack's sequence, or exits 3 with {@code <code>: <message>} on stderr.
 * Not a JUnit test and never shipped.
 */
public final class FixSubmitCli {
    private FixSubmitCli() {}

    public static void main(String[] args) {
        Map<String, String> env = System.getenv();
        String ordType = env.getOrDefault("FIX_TEST_ORD_TYPE", "limit");
        MatchingOrderCommand command = new MatchingOrderCommand(
                env.getOrDefault("FIX_TEST_CLORDID", "ORD-1"),
                "FIX.4.4",
                null,
                env.getOrDefault("FIX_TEST_SYMBOL", "BTC/USDT"),
                "buy",
                ordType,
                "1.50",
                ordType.equals("market") ? null : "100.25",
                "CLIENT",
                env.getOrDefault("FIX_TEST_TIF", "GTC"));
        MatchingSubmitResult result = MatchingSubmitPort.fromEnv(env).submit(command);
        if (!result.ok) {
            System.err.print(result.errorCode + ": " + result.errorMessage);
            System.exit(3);
        }
        System.out.print(result.ack.sequence);
    }
}
