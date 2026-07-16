import { Effect, ParseResult, Schema } from "effect"
import {
  RequestMetadata,
  SpanId,
  TraceFlags,
  TraceId
} from "../../services/RequestContext"

/**
 * W3C Trace Context standard header.
 * @see https://www.w3.org/TR/trace-context/#traceparent-header
 */
export const TRACEPARENT_HEADER = "traceparent"
export const DEFAULT_ACTOR_ID = "anonymous"

/**
 * version 00: 00-{trace-id}-{parent-id}-{trace-flags}
 * W3C가 금지하는 all-zero trace-id/parent-id도 negative lookahead로 거부한다.
 */
const TRACEPARENT_PATTERN = /^00-((?!0{32})[0-9a-f]{32})-((?!0{16})[0-9a-f]{16})-([0-9a-f]{2})$/

export const TraceParentHeader = Schema.String.pipe(
  Schema.pattern(TRACEPARENT_PATTERN)
)

export type TraceParentHeader = Schema.Schema.Type<typeof TraceParentHeader>

export interface TraceHeadersInput {
  readonly traceparent?: string
}

export interface BuildRequestMetadataOptions<R = never> {
  readonly headers: TraceHeadersInput
  readonly requestedAt: number
  readonly operation: string
  readonly generateTraceParent: Effect.Effect<string, never, R>
}

const decodeTraceParent = (
  value: string
): Effect.Effect<TraceParentHeader, ParseResult.ParseError> =>
  Schema.decodeUnknown(TraceParentHeader)(value)

const parseTraceParent = (value: TraceParentHeader) => {
  const match = TRACEPARENT_PATTERN.exec(value)

  // Schema가 같은 pattern을 먼저 검증하므로 도달할 수 없는 방어 분기다.
  if (match === null) throw new Error("Validated traceparent did not match")

  return {
    traceId: match[1] as TraceId,
    spanId: match[2] as SpanId,
    traceFlags: match[3] as TraceFlags
  }
}

export const buildRequestMetadata = <R>({
  headers,
  requestedAt,
  operation,
  generateTraceParent
}: BuildRequestMetadataOptions<R>): Effect.Effect<
  RequestMetadata,
  ParseResult.ParseError,
  R
> =>
  Effect.gen(function* () {
    const traceparent = yield* decodeTraceParent(
      headers.traceparent ?? (yield* generateTraceParent)
    )
    const trace = parseTraceParent(traceparent)

    return yield* Schema.decodeUnknown(RequestMetadata)({
      ...trace,
      actorId: DEFAULT_ACTOR_ID,
      requestedAt,
      operation
    })
  })

export const requestLogAnnotations = (metadata: RequestMetadata) => ({
  traceId: metadata.traceId,
  spanId: metadata.spanId,
  actorId: metadata.actorId,
  operation: metadata.operation
})

export const annotateRequestLogs = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  metadata: RequestMetadata
): Effect.Effect<A, E, R> =>
  effect.pipe(Effect.annotateLogs(requestLogAnnotations(metadata)))
