# Public invitation

Independent React/Vite public invitation app. Its deployed assets contain no Vue, iView, exchange shell or customer session. It imports the existing public intake, encrypted draft storage, countries, review formatting and API client as build-time source; they remain the single implementation of contact capture, continuation capabilities, UUID intent retries and revisions. It introduces no identity or money book, and the five audience schemas and public bare-JSON POST routes stay unchanged. Original Cult/Magic sources are locally modified; source receipts and MIT notices are in `src/components`, and the distributed notices include Paper Shaders (Apache-2.0).

## Serving

- Serve only the independent `dist/` over HTTPS at exact `join.intafaced.com`; `/`, `/join`, `/invest`, `/trade`, `/merchant`, `/academy`, `/partner`, `/waitlist` and `/join/*` return its index. Never serve the legacy exchange index on this host.
- `/api/ops/trpc/*` and `/api/identity/trpc/*` proxy to the existing edge without prefix rewrites. DNS, TLS and edge deployment are separate launch inputs; this source provisions no hosting and sends no email.
- The Vercel project must select `apps/invitation` and include the build-time source outside that root. `vercel.json` gives the cold-route fallback and excludes API paths; it supplies no backend proxy and proves no deployment. `INVITATION_EDGE_URL` changes the local dev proxy only.
- `/waitlist` calls svc-identity's public `waitlist.enroll` and `waitlist.position` (RC-campaigns-03). The invitation email for a released wave is not connected.
- `OUTREACH_CONTACT_URL` and `OUTREACH_RETENTION_NOTICE` are public publication seams: set real approved notices only after actual retention and backup behaviour is configured.

## Host check

`INTAFACED_APEX_HOST=… INTAFACED_APP_HOST=… INTAFACED_JOIN_HOST=… node apps/customer/deployment/host-dispatch.mjs` (HTTPS origins only) reads `/apex-deployment.json`, `/customer-deployment.json` and `/invitation-deployment.json` (this build's, from `public/`) and writes a `host-dispatch.json` receipt. A blank or malformed host, an unreachable host, a join host without the invitation descriptor, or a rewritten api prefix exits 1 with a typed `host.*` code. The receipt, not `hostDispatch` in the descriptor (which stays `unverified`), is the proof of what is served.

## Run

From the monorepo root with Node24:

```sh
pnpm --filter @intafaced/invitation install --frozen-lockfile
pnpm --filter @intafaced/invitation dev
pnpm --filter @intafaced/invitation build
node apps/invitation/test/journey.browser.mjs
```

Browser harnesses (`journey`, `focus`, `metal`, `completion`, `scene` in `apps/invitation/test/`) run after the app build and the shared contracts build, against strict local fixture replies; they never write to a live service or send email and prove the tested source, not production latency or delivery. The `metal`, `completion` and `scene` ones take `<NAME>_BROWSER_EXECUTABLE` and `<NAME>_HEADED=1` (`METAL`, `COMPLETION`, `SCENE`) for a hardware browser with a private temporary profile.

## Traps

- The copied MetalFx runtime keeps canvas-identity guards on its lost/restored handlers so an old teardown event cannot mark a new renderer lost. Native action visibility never waits on the decorative frame.
- The draft-storage open is bounded at three seconds; no capture is enabled before existing recovery reconciles.
- Completion animation runs only after the authoritative continuation read confirms a fresh completed draft; reduced motion, existing receipts and retried or recovered writes stay static, and it adds no request or email.
- The HaloInput glow appears only while a field has focus (design QA 2026-10-13).
