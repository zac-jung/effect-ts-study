import { expect, it } from "@effect/vitest"
import { Effect, ParseResult } from "effect"
import {
  ACTOR_ID_HEADER,
  DEFAULT_ACTOR_ID,
  REQUEST_ID_HEADER,
  annotateRequestLogs,
  buildRequestMetadata,
  requestLogAnnotations
} from "../src/adapters/http/requestMetadata"
import { RequestContext, type RequestMetadata } from "../src/services/RequestContext"

const metadata = (requestId: string): RequestMetadata => ({
  requestId,
  actorId: "anonymous",
  requestedAt: 0,
  operation: "CreateTodo"
})

it.effect("builds request metadata from valid headers", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: {
        requestId: "req.valid-1:ok",
        actorId: "actor.valid-2:ok"
      },
      requestedAt: 1234,
      operation: "CreateTodo",
      generateRequestId: Effect.succeed("generated-ignored")
    })

    expect(request).toEqual({
      requestId: "req.valid-1:ok",
      actorId: "actor.valid-2:ok",
      requestedAt: 1234,
      operation: "CreateTodo"
    })
  })
)

it.effect("generates missing request id and defaults actor to anonymous", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: {},
      requestedAt: 5678,
      operation: "ListTodos",
      generateRequestId: Effect.succeed("generated-request-id")
    })

    expect(request).toEqual({
      requestId: "generated-request-id",
      actorId: DEFAULT_ACTOR_ID,
      requestedAt: 5678,
      operation: "ListTodos"
    })
  })
)

it.effect(`rejects invalid ${REQUEST_ID_HEADER} header values`, () =>
  buildRequestMetadata({
    headers: {
      requestId: "bad space",
      actorId: "actor-1"
    },
    requestedAt: 1,
    operation: "CreateTodo",
    generateRequestId: Effect.succeed("generated-request-id")
  }).pipe(
    Effect.flip,
    Effect.tap((error) => {
      expect(ParseResult.TreeFormatter.formatErrorSync(error)).toContain("Expected a string matching the pattern")
      return Effect.void
    })
  )
)

it.effect(`rejects invalid ${ACTOR_ID_HEADER} header values`, () =>
  buildRequestMetadata({
    headers: {
      requestId: "req-1",
      actorId: ""
    },
    requestedAt: 1,
    operation: "CreateTodo",
    generateRequestId: Effect.succeed("generated-request-id")
  }).pipe(
    Effect.flip,
    Effect.tap((error) => {
      expect(ParseResult.TreeFormatter.formatErrorSync(error)).toContain("Expected a string at least 1 character(s) long")
      return Effect.void
    })
  )
)

it.effect("provides stable request log annotations", () =>
  Effect.gen(function* () {
    const request = yield* buildRequestMetadata({
      headers: {
        requestId: "req-logs-1",
        actorId: "actor-logs-1"
      },
      requestedAt: 100,
      operation: "DeleteTodo",
      generateRequestId: Effect.succeed("generated-request-id")
    })

    expect(requestLogAnnotations(request)).toEqual({
      requestId: "req-logs-1",
      actorId: "actor-logs-1",
      operation: "DeleteTodo"
    })

    const value = yield* annotateRequestLogs(Effect.succeed("ok"), request)
    expect(value).toBe("ok")
  })
)

it.effect("isolates request metadata between concurrent effects", () =>
  Effect.gen(function* () {
    const readRequestId = Effect.gen(function* () {
      yield* Effect.yieldNow()
      return (yield* RequestContext).requestId
    })

    const requestIds = yield* Effect.all(
      [
        readRequestId.pipe(
          Effect.provideService(RequestContext, metadata("request-a"))
        ),
        readRequestId.pipe(
          Effect.provideService(RequestContext, metadata("request-b"))
        )
      ],
      { concurrency: "unbounded" }
    )

    expect(requestIds).toEqual(["request-a", "request-b"])
  })
)
