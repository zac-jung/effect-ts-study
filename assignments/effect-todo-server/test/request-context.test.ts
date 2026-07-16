import { expect, it } from "@effect/vitest"
import { Effect, ParseResult } from "effect"
import {
  DEFAULT_ACTOR_ID,
  TRACEPARENT_HEADER,
  annotateRequestLogs,
  buildRequestMetadata,
  requestLogAnnotations
} from "../src/adapters/http/requestMetadata"
import { RequestContext, type RequestMetadata } from "../src/services/RequestContext"

const TRACE_ID_A = "4bf92f3577b34da6a3ce929d0e0e4736"
const TRACE_ID_B = "0af7651916cd43dd8448eb211c80319c"
const SPAN_ID_A = "00f067aa0ba902b7"
const TRACEPARENT_A = `00-${TRACE_ID_A}-${SPAN_ID_A}-01`

const metadata = (traceId: string): RequestMetadata => ({
  traceId,
  spanId: SPAN_ID_A,
  traceFlags: "01",
  actorId: DEFAULT_ACTOR_ID,
  requestedAt: 0,
  operation: "CreateTodo"
})

it.effect("extracts W3C trace context from a valid traceparent", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: { traceparent: TRACEPARENT_A },
      requestedAt: 1234,
      operation: "CreateTodo",
      generateTraceParent: Effect.succeed("unused")
    })

    expect(request).toEqual({
      traceId: TRACE_ID_A,
      spanId: SPAN_ID_A,
      traceFlags: "01",
      actorId: DEFAULT_ACTOR_ID,
      requestedAt: 1234,
      operation: "CreateTodo"
    })
  })
)

it.effect("generates W3C trace context when traceparent is missing", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: {},
      requestedAt: 5678,
      operation: "ListTodos",
      generateTraceParent: Effect.succeed(TRACEPARENT_A)
    })

    expect(request.traceId).toBe(TRACE_ID_A)
    expect(request.spanId).toBe(SPAN_ID_A)
    expect(request.actorId).toBe(DEFAULT_ACTOR_ID)
  })
)

it.effect(`rejects invalid ${TRACEPARENT_HEADER} values`, () =>
  buildRequestMetadata({
    headers: { traceparent: "not-a-traceparent" },
    requestedAt: 1,
    operation: "CreateTodo",
    generateTraceParent: Effect.succeed(TRACEPARENT_A)
  }).pipe(
    Effect.flip,
    Effect.tap((error) => {
      expect(ParseResult.TreeFormatter.formatErrorSync(error)).toContain(
        "Expected a string matching the pattern"
      )
      return Effect.void
    })
  )
)

it.effect("provides stable trace log annotations", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: { traceparent: TRACEPARENT_A },
      requestedAt: 100,
      operation: "DeleteTodo",
      generateTraceParent: Effect.succeed("unused")
    })

    expect(requestLogAnnotations(request)).toEqual({
      traceId: TRACE_ID_A,
      spanId: SPAN_ID_A,
      actorId: DEFAULT_ACTOR_ID,
      operation: "DeleteTodo"
    })

    const value = yield* annotateRequestLogs(Effect.succeed("ok"), request)
    expect(value).toBe("ok")
  })
)

it.effect("isolates trace metadata between concurrent request effects", () =>
  Effect.gen(function* () {
    const readTraceId = Effect.gen(function* () {
      yield* Effect.yieldNow()
      return (yield* RequestContext).traceId
    })

    const traceIds = yield* Effect.all(
      [
        readTraceId.pipe(Effect.provideService(RequestContext, metadata(TRACE_ID_A))),
        readTraceId.pipe(Effect.provideService(RequestContext, metadata(TRACE_ID_B)))
      ],
      { concurrency: "unbounded" }
    )

    expect(traceIds).toEqual([TRACE_ID_A, TRACE_ID_B])
  })
)
