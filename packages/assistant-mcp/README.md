# @intafaced/assistant-mcp

The MCP server a person's own outside assistant runs to trade on its agent account (DV-tools-02; J-agents-21 #7). It holds no state and moves no money: what the agent key may do is decided by our services.

```sh
INTAFACED_API_URL=<Edge base URL> \
INTAFACED_AGENT_KEY=<agent key> \
INTAFACED_AGENT_SIGNING_SECRET=<the key's signing secret> \
  node packages/assistant-mcp/src/server.ts
```

`place_order` places a spot or perpetual order on the agent account (`POST /api/v1/venue/agent/orders`). The same `clientOrderId` is the same order.

The agent key reaches that route and no other: a move, withdrawal, bank, card or other-account call refuses `auth.scope_denied` at our API.

Where the server is hosted and whether the package is published are the owner's (spec `developer-tools.md` DV-tools-02, decision note). Until then it runs from this repository. Node 22.18+ runs `src/server.ts` as it is (type stripping).
