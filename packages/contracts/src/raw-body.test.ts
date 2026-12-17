import { describe, expect, it } from 'vitest';
import { inboundRawBodyOf, rawBodyOf, retainRawBody, type RawBodyHost } from './raw-body.js';

function fakeHost() {
  let parser: ((req: object, body: Buffer, done: (err: Error | null, body?: unknown) => void) => void) | null = null;
  let hook: ((req: object, reply: unknown, done: (err?: Error) => void) => void) | null = null;

  const host: RawBodyHost = {
    addContentTypeParser(_contentType, _options, handler) {
      parser = handler;
      return undefined;
    },
    addHook(_name, h) {
      hook = h;
      return undefined;
    },
  };

  return {
    host,
    request(body?: string, headers: Record<string, string> = {}) {
      const req = { headers };
      hook?.(req, {}, () => undefined);

      if (body === undefined) return { req, error: null as Error | null, parsed: undefined as unknown };

      let error: Error | null = null;
      let parsed: unknown;
      parser?.(req, Buffer.from(body, 'utf8'), (err, value) => {
        error = err;
        parsed = value;
      });
      return { req, error, parsed };
    },
  };
}

describe('raw body retention — the parser it replaces', () => {
  it.each([
    '{ "__proto__": { "a": 42 } }',
    '{ "nested": { "__proto__": { "a": 1 } } }',
    '[{ "__proto__": { "a": 1 } }]',
    '{ "a": 5, "b": 6, "\\u005f_proto__": { "x": 7 } }',
  ])('answers 400 and does not pass a body that contains __proto__ (%s)', (body) => {
    const { host, request } = fakeHost();
    retainRawBody(host);

    const { req, error, parsed } = request(body);

    expect(parsed).toBeUndefined();
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      statusCode: 400,
      code: 'FST_ERR_CTP_INVALID_JSON_BODY',
      message: "Body is not valid JSON but content-type is set to 'application/json'",
    });
    const raw = rawBodyOf(req);
    expect(raw.retained && raw.bytes.toString('utf8')).toBe(body);
  });

  it.each([
    '{ "constructor": { "prototype": { "foo": "bar" } } }',
    '{ "b": { "constructor": { "prototype": { "x": 1 } } } }',
    '{ "a": 5, "b": 6, "\\u0063\\u006fnstructor": {"prototype":{"bar":"baz"}} }',
  ])('answers 400 and does not pass a body that contains constructor.prototype (%s)', (body) => {
    const { host, request } = fakeHost();
    retainRawBody(host);

    const { req, error, parsed } = request(body);

    expect(parsed).toBeUndefined();
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      statusCode: 400,
      code: 'FST_ERR_CTP_INVALID_JSON_BODY',
      message: "Body is not valid JSON but content-type is set to 'application/json'",
    });
    const raw = rawBodyOf(req);
    expect(raw.retained && raw.bytes.toString('utf8')).toBe(body);
  });

  it('still parses a normal object whose constructor key is not constructor.prototype', () => {
    const { host, request } = fakeHost();
    retainRawBody(host);

    const body = '{"constructor":{"bar":"baz"},"b":"__proto__","n":null}';
    const { error, parsed } = request(body);

    expect(error).toBeNull();
    expect(parsed).toEqual({ constructor: { bar: 'baz' }, b: '__proto__', n: null });
  });
});

describe('raw body retention — a body that no retaining parser kept', () => {
  it('does not call an announced body empty (tRPC adapter / text-plain parser)', () => {
    const { host, request } = fakeHost();
    retainRawBody(host);
    const { req } = request(undefined, { 'content-length': '41' });
    expect(rawBodyOf(req)).toEqual({ retained: false, unread: true });
  });

  it('treats any transfer-encoding as an announced body', () => {
    const { host, request } = fakeHost();
    retainRawBody(host);
    const { req } = request(undefined, { 'transfer-encoding': 'chunked' });
    expect(rawBodyOf(req)).toEqual({ retained: false, unread: true });
  });

  it('still reports an announced-empty body (content-length 0, or none) as empty', () => {
    const { host, request } = fakeHost();
    retainRawBody(host);
    for (const headers of [{}, { 'content-length': '0' }] as Array<Record<string, string>>) {
      const { req } = request(undefined, headers);
      const raw = rawBodyOf(req);
      expect(raw.retained && raw.bytes.length).toBe(0);
    }
  });

  it('fails closed on a marked request object with no headers', () => {
    const { host } = fakeHost();
    retainRawBody(host);
    let marker: ((req: object, reply: unknown, done: () => void) => void) | undefined;
    retainRawBody({ addContentTypeParser: () => undefined, addHook: (_n, h) => ((marker = h), undefined) });
    const bare = {};
    marker?.(bare, {}, () => undefined);
    expect(rawBodyOf(bare)).toEqual({ retained: false, unread: true });
  });

  it('inboundRawBodyOf binds the exact wire string an adapter left on req.body', () => {
    const wire = '{"b":1,  "a":"café"}';
    const raw = inboundRawBodyOf({ body: wire });
    expect(raw.retained && raw.bytes.equals(Buffer.from(wire, 'utf8'))).toBe(true);
  });

  it('inboundRawBodyOf binds a buffer body and otherwise defers to rawBodyOf', () => {
    const buf = Buffer.from('xyz');
    expect(inboundRawBodyOf({ body: buf })).toEqual({ retained: true, bytes: buf });
    expect(inboundRawBodyOf({ body: { parsed: true } })).toEqual({ retained: false });
  });
});
