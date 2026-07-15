import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { RequestContext, type RequestMetadata } from "../src/services/RequestContext"

const metadata = (requestId: string): RequestMetadata => ({
  requestId,
  actorId: "anonymous",
  requestedAt: 0,
  operation: "CreateTodo"
})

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
