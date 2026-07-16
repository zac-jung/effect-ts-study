import { Context, Schema } from "effect"

/** W3C Trace Context trace-id: 16 bytes, lowercase hex, not all zero. */
export const TraceId = Schema.String.pipe(
  Schema.pattern(/^(?!0{32}$)[0-9a-f]{32}$/)
)

export type TraceId = Schema.Schema.Type<typeof TraceId>

/** W3C Trace Context parent-id/span-id: 8 bytes, lowercase hex, not all zero. */
export const SpanId = Schema.String.pipe(
  Schema.pattern(/^(?!0{16}$)[0-9a-f]{16}$/)
)

export type SpanId = Schema.Schema.Type<typeof SpanId>

export const TraceFlags = Schema.String.pipe(Schema.pattern(/^[0-9a-f]{2}$/))
export type TraceFlags = Schema.Schema.Type<typeof TraceFlags>

export const RequestMetadata = Schema.Struct({
  traceId: TraceId,
  spanId: SpanId,
  traceFlags: TraceFlags,
  actorId: Schema.String,
  requestedAt: Schema.Number,
  operation: Schema.String
})

export type RequestMetadata = Schema.Schema.Type<typeof RequestMetadata>

/**
 * RequestMetadata를 program에 주입하고 조회하는 DI key.
 * HTTP adapter가 요청마다 값을 제공하고 program은 yield* RequestContext로 읽는다.
 */
export class RequestContext extends Context.Tag("RequestContext")<
  RequestContext,
  RequestMetadata
>() {}
