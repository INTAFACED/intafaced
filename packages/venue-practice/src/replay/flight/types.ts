/**
 * Typed causal flight-recorder tape, perturbation schedule, and verdict types.
 * Every money figure in beliefs and wire payloads stays a decimal string or bigint Amount — never a JS number.
 */

export interface FlightViewport {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

export interface FlightTarget {
  readonly testId?: string | null;
  readonly role?: string | null;
  readonly ariaLabel?: string | null;
  readonly name?: string | null;
  readonly tag: string;
  readonly cssPath?: string | null;
  readonly text?: string | null;
  readonly x?: number;
  readonly y?: number;
}

export interface FlightAuthProjection {
  readonly authenticated: boolean;
  /** Deterministic RFC-4122 v4-shaped UUID derived via HMAC so sessionSchema accepts it during offline replay. */
  readonly syntheticUserId: string | null;
  /** KycLadderLevel string ('none' | 'basic' | 'full' | 'institutional'), never a number. */
  readonly tier?: string | null;
  readonly trd?: boolean | null;
  readonly ttlSeconds?: number | null;
  readonly handle?: string | null;
  readonly emailVerified?: boolean | null;
}

export interface FlightWalletProjection {
  readonly hasWallet: boolean;
  readonly walletId?: string | null;
  readonly address?: string | null;
  readonly chainId?: number | null;
  readonly keptInBrowser?: boolean | null;
}

export interface FlightBeliefQuote {
  readonly symbol: string;
  readonly mark: string | null;
  readonly bid: string | null;
  readonly ask: string | null;
}

export interface FlightBeliefAccount {
  readonly equity: string | null;
  readonly cash: string | null;
  readonly free: string | null;
}

export interface FlightBeliefPosition {
  readonly symbol: string;
  readonly side: string;
  readonly size: string;
  readonly entry: string | null;
  readonly mark: string | null;
  readonly unrealisedPnl: string | null;
}

interface FlightEventBase {
  readonly seq: number;
  readonly tMs: number;
}

export interface FlightHttpStartEvent extends FlightEventBase {
  readonly kind: 'http.start';
  readonly rid: string;
  readonly method: string;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly reqBody?: unknown;
}

export interface FlightHttpHeadersEvent extends FlightEventBase {
  readonly kind: 'http.headers';
  readonly rid: string;
  readonly status: number;
  readonly ok: boolean;
  readonly contentType?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly omitted?: string | null;
}

export interface FlightHttpBodyEvent extends FlightEventBase {
  readonly kind: 'http.body';
  readonly rid: string;
  readonly status: number;
  readonly ok: boolean;
  readonly bodyRef?: string | null;
  readonly body?: unknown;
  readonly authProjection?: FlightAuthProjection | null;
  readonly walletProjection?: FlightWalletProjection | null;
  readonly omitted?: string | null;
  readonly error?: string | null;
  readonly errorMessage?: string | null;
}

export interface FlightHttpErrorEvent extends FlightEventBase {
  readonly kind: 'http.error';
  readonly rid: string;
  readonly error: string;
}

export interface FlightWsOpenEvent extends FlightEventBase {
  readonly kind: 'ws.open';
  readonly connId: string;
  readonly path: string;
}

export interface FlightWsInEvent extends FlightEventBase {
  readonly kind: 'ws.in';
  readonly connId: string;
  readonly data: unknown;
}

export interface FlightWsOutEvent extends FlightEventBase {
  readonly kind: 'ws.out';
  readonly connId: string;
  readonly data: unknown;
}

export interface FlightWsCloseEvent extends FlightEventBase {
  readonly kind: 'ws.close';
  readonly connId: string;
  readonly code?: number;
  readonly reason?: string;
}

export interface FlightWsErrorEvent extends FlightEventBase {
  readonly kind: 'ws.error';
  readonly connId: string;
}

export interface FlightUiPressEvent extends FlightEventBase {
  readonly kind: 'ui.press';
  readonly target: FlightTarget;
  readonly button?: number;
}

export interface FlightUiHoldEvent extends FlightEventBase {
  readonly kind: 'ui.hold';
  readonly target: FlightTarget;
  readonly downMs: number;
  readonly upMs: number;
  readonly durationMs: number;
  readonly cancelled: boolean;
  readonly movedPx?: number;
  readonly peakDx?: number;
  readonly peakDy?: number;
}

export interface FlightUiKeyEvent extends FlightEventBase {
  readonly kind: 'ui.key';
  readonly key: string;
  readonly code?: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly alt?: boolean;
  readonly shift?: boolean;
  readonly target?: FlightTarget;
  readonly redacted?: boolean;
}

export interface FlightUiInputEvent extends FlightEventBase {
  readonly kind: 'ui.input';
  readonly target: FlightTarget;
  readonly value?: string;
  readonly redacted?: boolean;
  readonly length: number;
}

export interface FlightUiNavEvent extends FlightEventBase {
  readonly kind: 'ui.nav';
  readonly route: string;
  readonly navKind: 'push' | 'replace' | 'pop';
}

export interface FlightUiResizeEvent extends FlightEventBase {
  readonly kind: 'ui.resize';
  readonly width: number;
  readonly height: number;
}

export interface FlightUiVisibilityEvent extends FlightEventBase {
  readonly kind: 'ui.visibility';
  readonly state: 'visible' | 'hidden';
}

export interface FlightUiNetworkEvent extends FlightEventBase {
  readonly kind: 'ui.network';
  readonly online: boolean;
}

export interface FlightUiStorageEvent extends FlightEventBase {
  readonly kind: 'ui.storage';
  readonly area: 'local' | 'session';
  readonly op: 'set' | 'remove' | 'clear';
  readonly key?: string;
  readonly value?: string;
}

export type FlightSessionCoordOutcome = 'early_consumed' | 'other_tab' | 'unavailable' | 'retry' | 'account_changed' | 'signed_out';

export interface FlightSessionCoordEvent extends FlightEventBase {
  readonly kind: 'session.coord';
  readonly outcome: FlightSessionCoordOutcome;
}

export type FlightProduct = 'desk' | 'home' | 'phone';

export interface FlightBeliefEvent extends FlightEventBase {
  readonly kind: 'belief';
  readonly route: string;
  readonly product: FlightProduct;
  readonly mode: string;
  readonly signedIn: boolean;
  readonly market?: string | null;
  readonly quote?: FlightBeliefQuote | null;
  readonly account?: FlightBeliefAccount | null;
  readonly positions?: readonly FlightBeliefPosition[];
  readonly ordersCount?: number;
  readonly openOrderIds?: readonly string[];
  readonly holdsCount?: number;
  readonly copyAt?: string | null;
}

export type FlightFaultKind = 'error' | 'rejection' | 'boundary';

export interface FlightFaultEvent extends FlightEventBase {
  readonly kind: 'fault';
  readonly faultKind: FlightFaultKind;
  readonly name: string;
  readonly message: string;
  readonly source?: string | null;
  readonly line?: number | null;
  readonly col?: number | null;
}

export type FlightEvent =
  | FlightHttpStartEvent
  | FlightHttpHeadersEvent
  | FlightHttpBodyEvent
  | FlightHttpErrorEvent
  | FlightWsOpenEvent
  | FlightWsInEvent
  | FlightWsOutEvent
  | FlightWsCloseEvent
  | FlightWsErrorEvent
  | FlightUiPressEvent
  | FlightUiHoldEvent
  | FlightUiKeyEvent
  | FlightUiInputEvent
  | FlightUiNavEvent
  | FlightUiResizeEvent
  | FlightUiVisibilityEvent
  | FlightUiNetworkEvent
  | FlightUiStorageEvent
  | FlightSessionCoordEvent
  | FlightBeliefEvent
  | FlightFaultEvent;

export type FlightEventKind = FlightEvent['kind'];

export interface FlightTape {
  readonly version: 1;
  readonly sessionId: string;
  readonly actor: string;
  readonly startedAtMs: number;
  readonly servedCommit: string;
  readonly initialRoute: string;
  readonly viewport: FlightViewport;
  readonly reducedMotion: boolean;
  readonly initialStorage: Readonly<Record<string, string>>;
  readonly events: readonly FlightEvent[];
  readonly blobs?: Readonly<Record<string, unknown>>;
  readonly warmStart?: boolean;
  readonly truncated?: boolean;
}

export type FlightPerturbation =
  | { readonly kind: 'swap'; readonly seqA: number; readonly seqB: number }
  | { readonly kind: 'delay'; readonly seq: number; readonly deltaMs: number }
  | { readonly kind: 'drop'; readonly seq: number }
  | { readonly kind: 'override'; readonly seq: number; readonly patch: Readonly<Record<string, unknown>> };

export interface FlightSliceOptions {
  readonly targetMs?: number;
  readonly windowMs?: number;
  readonly maxFullSessionMs?: number;
}

export interface FlightDivergence {
  readonly seq: number;
  readonly index: number;
  readonly kind: 'belief' | 'fault';
  readonly field: string;
  readonly recorded: unknown;
  readonly replayed: unknown;
}

export type FlightVerdictReason = 'fault' | 'belief' | 'clean' | 'none';

export interface FlightVerdict {
  readonly reproduced: boolean;
  readonly matchedReason: FlightVerdictReason;
  readonly elapsedMs: number;
  readonly recordedBeliefCount: number;
  readonly replayedBeliefCount: number;
  readonly recordedFaultCount: number;
  readonly replayedFaultCount: number;
  readonly matchedFaultCount: number;
  readonly firstDivergence: FlightDivergence | null;
  readonly divergences: readonly FlightDivergence[];
  readonly summary: string;
}

export type FlightScheduleErrorCode = 'invalid_tape' | 'duplicate_seq' | 'missing_seq' | 'invalid_perturbation' | 'invalid_window';

export class FlightScheduleError extends Error {
  constructor(
    readonly code: FlightScheduleErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FlightScheduleError';
  }
}
