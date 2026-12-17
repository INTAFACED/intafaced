# apps/customer

The customer app (Vite and React). Rooms go in `apps/customer/src/features/<area>/`, routed from the area's routes file; add a new screen id to `ScreenId` in `apps/customer/src/app/screen-types.ts` first. Feature-registry status is proof state, never visibility.
Types come from a browser-safe `@intafaced/contracts` subpath (add one to `packages/contracts` if none exists); never hand-declare response schemas. Where no contract exists, say so at the top of the file, keep the schema small and tolerant of extra keys, money as decimal strings. The contracts root pulls in server code; narrow a contract schema with `.refine` or `.extend`, never copy its fields.
