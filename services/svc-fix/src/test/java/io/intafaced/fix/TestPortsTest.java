package io.intafaced.fix;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Arrays;
import org.junit.jupiter.api.Test;

/** Ports picked together never repeat (#11638: drop-copy was once handed the order-entry port). */
class TestPortsTest {

    @Test
    void portsPickedTogetherAreAllDifferent() throws Exception {
        for (int round = 0; round < 500; round++) {
            int[] ports = TestPorts.distinct(3);
            assertEquals(3, Arrays.stream(ports).distinct().count(), "round " + round + ": " + Arrays.toString(ports));
        }
    }
}
