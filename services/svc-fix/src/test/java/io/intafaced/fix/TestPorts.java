package io.intafaced.fix;

import java.net.ServerSocket;
import java.util.ArrayList;
import java.util.List;

/**
 * Free local ports for a test that needs several at once (#11638). Every socket stays open until the last port is
 * picked, so the operating system cannot hand the same port out twice; picking them one at a time, each socket closed
 * before the next is opened, could give order-entry and drop-copy the same port.
 */
final class TestPorts {

    private TestPorts() {}

    static int[] distinct(int count) throws Exception {
        List<ServerSocket> held = new ArrayList<>(count);
        try {
            int[] ports = new int[count];
            for (int i = 0; i < count; i++) {
                ServerSocket socket = new ServerSocket(0);
                held.add(socket);
                socket.setReuseAddress(true);
                ports[i] = socket.getLocalPort();
            }
            return ports;
        } finally {
            for (ServerSocket socket : held) {
                socket.close();
            }
        }
    }
}
