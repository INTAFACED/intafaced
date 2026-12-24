import { createRequire } from 'node:module';
import { diag, DiagConsoleLogger, DiagLogLevel, trace, type DiagLogger } from '@opentelemetry/api';
import type * as OtlpHttp from '@opentelemetry/exporter-trace-otlp-http';
import type * as OtelResources from '@opentelemetry/resources';
import type * as OtelSdkBase from '@opentelemetry/sdk-trace-base';
import type * as OtelSdkNode from '@opentelemetry/sdk-trace-node';
import type * as OtelSemconv from '@opentelemetry/semantic-conventions';

const require = createRequire(import.meta.url);

/**
 * External: The thing that makes §9 tracing real.
 *
 * Every service in this repo already writes spans — `withMoneySpan` in each
 * `src/tracing.ts`, tagging `intafaced.money_path=true` so the collector's tail
 * sampler keeps money at 100% (tooling/infra/otel-collector.yaml). The
 * collector, Tempo, Grafana and `OTEL_EXPORTER_OTLP_ENDPOINT` were all already
 * wired. One piece was missing, and it is the piece that matters:
 *
 *   `@opentelemetry/api` on its own is a NO-OP.
 *
 * With no registered TracerProvider, `trace.getTracer()` hands back the no-op
 * tracer, `startActiveSpan` runs the callback, and the span is discarded before
 * it reaches a wire. Every span this platform has ever produced went nowhere.
 * That is not a degraded mode you can see on a dashboard — it looks exactly
 * like a healthy service that nothing has happened in yet. This module
 * registers the provider, so the spans already being written arrive in Tempo.
 *
 * ## Why a TracerProvider and not `NodeSDK` + auto-instrumentations
 *
 * `@opentelemetry/auto-instrumentations-node` patches Fastify / `postgres` /
 * NATS by intercepting CommonJS `require`. This repo is `"type": "module"`, and
 * in ESM those patches only apply when the process is started with the loader
 * hook (`--import @opentelemetry/instrumentation/hook.mjs`). Shipping the
 * auto-instrumentation packages without that flag would reproduce the exact
 * failure being fixed here: dependencies installed, wiring apparently present,
 * nothing emitted. Manual spans need no patching, and manual spans are where
 * the money is. Auto-instrumentation is a separate change that must land with
 * the loader flag and a test that proves a Fastify span exists.
 *
 * ## Failure posture
 *
 * Telemetry must never take down a money service. A collector that is down, a
 * DNS failure, a full export queue — all of it is the SDK's problem and is
 * reported through the diag channel, never thrown into a caller's request. The
 * one thing this module DOES insist on is flushing on shutdown: a batch
 * processor holds spans in memory, so a service that exits without flushing
 * loses its final batch — including, on a bad day, the last ledger post before
 * the crash you are trying to explain.
 */

export interface TelemetryOptions {
  serviceName: string;
  endpoint: string;
  enabled: boolean;
  environment?: string;
  version?: string;
  debug?: boolean;
  diagLogger?: DiagLogger;
}

export interface TelemetryHandle {
  readonly enabled: boolean;
  shutdown(): Promise<void>;
}

const NOOP: TelemetryHandle = { enabled: false, async shutdown() {} };

export function startTelemetry(options: TelemetryOptions): TelemetryHandle {
  if (!options.enabled) return NOOP;

  // Lazy-load the OpenTelemetry SDK and HTTP exporter only when tracing is enabled so
  // services with OTEL_ENABLED=false skip ~14 MB RSS and ~2s of startup module loading each.
  const otlpHttp: typeof OtlpHttp = require('@opentelemetry/exporter-trace-otlp-http');
  const otelResources: typeof OtelResources = require('@opentelemetry/resources');
  const otelSdkBase: typeof OtelSdkBase = require('@opentelemetry/sdk-trace-base');
  const otelSdkNode: typeof OtelSdkNode = require('@opentelemetry/sdk-trace-node');
  const otelSemconv: typeof OtelSemconv = require('@opentelemetry/semantic-conventions');

  diag.setLogger(options.diagLogger ?? new DiagConsoleLogger(), options.debug ? DiagLogLevel.INFO : DiagLogLevel.WARN);

  const exporter = new otlpHttp.OTLPTraceExporter({
    url: `${options.endpoint.replace(/\/+$/, '')}/v1/traces`,
  });

  const provider = new otelSdkNode.NodeTracerProvider({
    resource: otelResources.resourceFromAttributes({
      [otelSemconv.ATTR_SERVICE_NAME]: options.serviceName,
      ...(options.version ? { [otelSemconv.ATTR_SERVICE_VERSION]: options.version } : {}),
      ...(options.environment ? { [otelSemconv.ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: options.environment } : {}),
    }),
    spanProcessors: [new otelSdkBase.BatchSpanProcessor(exporter)],
  });

  provider.register();

  let shutdownPromise: Promise<void> | undefined;
  return {
    enabled: true,
    shutdown() {
      if (shutdownPromise) return shutdownPromise;
      shutdownPromise = (async () => {
        try {
          await provider.shutdown();
        } catch (err) {
          diag.warn('telemetry shutdown failed', err);
        }
      })();
      return shutdownPromise;
    },
  };
}

export function registerProcessHooks(handle: TelemetryHandle): void {
  if (!handle.enabled) return;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void handle.shutdown();
    });
  }
}

export function isTelemetryActive(): boolean {
  const probe = trace.getTracer('intafaced.telemetry.probe').startSpan('probe');
  return probe.isRecording();
}
