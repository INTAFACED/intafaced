# Public invitation

Independent React/Vite public invitation app: no exchange shell or customer session in its assets. It builds the existing public intake, encrypted draft storage, countries, review formatting and API client from source, and keeps the five audience schemas and public bare-JSON POST routes unchanged. Original Cult/Magic sources are locally modified; MIT notices (and Paper Shaders, Apache-2.0) are in `src/components`. The shared intake stays the single implementation of contact capture, continuation, UUID intent retries and revisions; this app adds no identity or money book.

- Serve only `dist/` over HTTPS at exact `join.intafaced.com`; `/`, `/join`, `/invest`, `/trade`, `/merchant`, `/academy`, `/partner`, `/waitlist` and `/join/*` return its index. The beta serves it (`tooling/beta/beta-front.mjs`).
- `/api/ops/trpc/*` and `/api/identity/trpc/*` proxy to the edge without prefix rewrites. `INVITATION_EDGE_URL` changes the local dev proxy only.
- `/waitlist` calls svc-identity's `waitlist.enroll` and `waitlist.position` (RC-campaigns-03); the released-wave email is not connected.
- Set `OUTREACH_CONTACT_URL` and `OUTREACH_RETENTION_NOTICE` only to approved notices, after retention and backup behaviour is configured.
- `INTAFACED_APEX_HOST=… INTAFACED_APP_HOST=… INTAFACED_JOIN_HOST=… node apps/customer/deployment/host-dispatch.mjs` writes the `host-dispatch.json` receipt (typed `host.*` exit 1); that receipt, not the descriptor's `unverified` `hostDispatch`, proves what is served.
- Browser harnesses in `apps/invitation/test/` (`journey`, `focus`, `metal`, `completion`, `scene`) run after the app and contracts builds against local fixtures; `metal`, `completion` and `scene` take `<NAME>_BROWSER_EXECUTABLE` and `<NAME>_HEADED=1`.
- The MetalFx lost/restored handlers keep canvas-identity guards; draft-storage open is bounded at three seconds and no capture is enabled before recovery reconciles; completion animation runs only after the authoritative continuation read confirms a fresh completed draft; the HaloInput glow shows only on focus (design QA 2026-10-13).
