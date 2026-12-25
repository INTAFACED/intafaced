import { retainRawBody, type RawBodyHost } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest, type HttpServiceRequest, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceVerifier } from '@intafaced/contracts/service-keys';
import { answerTestAgeDoor, type TestAgeSubject } from './test-age.js';

export const TEST_AGE_PATH = '/internal/test/age' as const;

export interface TestAgeDoorRequest extends HttpServiceRequest {
  readonly log: { warn(fields: object, message: string): void };
}

export interface TestAgeDoorReply {
  code(status: number): { send(body: unknown): unknown };
}

export interface TestAgeDoorHost extends RawBodyHost {
  post(path: string, handler: (req: TestAgeDoorRequest, reply: TestAgeDoorReply) => Promise<unknown>): unknown;
}

export interface TestAgeDoorDeps {
  readonly open: boolean;
  readonly internalSecret: string | undefined;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
  readonly subjects: Readonly<Record<string, TestAgeSubject>>;
  readonly installRawBody?: boolean;
}

export function registerTestAgeDoor(app: TestAgeDoorHost, deps: TestAgeDoorDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  app.post(TEST_AGE_PATH, async (req, reply) => {
    const auth = verifyServiceRequest(req, {
      verifier: deps.s2s?.verifier,
      mode: deps.s2s?.mode,
      legacySecret: deps.internalSecret,
      bodyBindMode: 'require',
    });
    if (auth.service === null || auth.service === 'svc-edge') {
      return reply.code(401).send({ error: 'test_age.unauthenticated', message: 'the TEST age door answers a signed service call only' });
    }
    const answer = await answerTestAgeDoor(deps.open, deps.subjects, req.body);
    if (answer.status === 200) req.log.warn({ ...answer.body, caller: auth.service }, 'TEST record aged');
    return reply.code(answer.status).send(answer.body);
  });
}
