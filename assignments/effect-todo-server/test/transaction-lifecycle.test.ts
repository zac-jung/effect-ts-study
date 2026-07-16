import { SqlClient } from "@effect/sql"
import { SqlError } from "@effect/sql/SqlError"
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Ref } from "effect"
import { TransactionManagerLive } from "../src/layers/TransactionManagerLive"
import {
  BeforeCommitError,
  TransactionManager
} from "../src/services/TransactionManager"

const makeTransactionTestLive = Effect.gen(function* () {
  const eventsRef = yield* Ref.make<Array<string>>([])

  const push = (event: string) => Ref.update(eventsRef, (events) => [...events, event])

  const sqlClient = {
    withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.tap(() => push("commit")),
        Effect.catchAllCause((cause) => push("rollback").pipe(Effect.zipRight(Effect.failCause(cause))))
      )
  } as Pick<SqlClient.SqlClient, "withTransaction"> as SqlClient.SqlClient

  return {
    eventsRef,
    live: TransactionManagerLive.pipe(
      Layer.provide(Layer.succeed(SqlClient.SqlClient, sqlClient))
    )
  }
})

const getEvents = (eventsRef: Ref.Ref<Array<string>>) => Ref.get(eventsRef)

it.effect("runs transaction lifecycle in deterministic commit order", () =>
  Effect.gen(function* () {
    const { eventsRef, live } = yield* makeTransactionTestLive
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))

    const result = yield* transactionManager.run(
      pushEvent(eventsRef, "body").pipe(Effect.as("ok")),
      {
        beforeCommit: () => pushEvent(eventsRef, "beforeCommit"),
        beforeCompletion: pushEvent(eventsRef, "beforeCompletion"),
        afterCommit: () => pushEvent(eventsRef, "afterCommit"),
        afterCompletion: () => pushEvent(eventsRef, "afterCompletion")
      }
    )

    expect(result).toBe("ok")
    expect(yield* getEvents(eventsRef)).toEqual([
      "body",
      "beforeCommit",
      "beforeCompletion",
      "commit",
      "afterCommit",
      "afterCompletion"
    ])
  })
)

it.effect("rolls back when body fails and preserves rollback lifecycle order", () =>
  Effect.gen(function* () {
    const { eventsRef, live } = yield* makeTransactionTestLive
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))
    const bodyError = new Error("body failed")

    const error = yield* transactionManager.run(
      pushEvent(eventsRef, "body").pipe(Effect.zipRight(Effect.fail(bodyError))),
      {
        beforeCompletion: pushEvent(eventsRef, "beforeCompletion"),
        afterRollback: () => pushEvent(eventsRef, "afterRollback"),
        afterCompletion: (exit) =>
          pushEvent(eventsRef, `afterCompletion:${Exit.isFailure(exit) ? "failure" : "success"}`)
      }
    ).pipe(Effect.flip)

    expect(error).toBe(bodyError)
    expect(yield* getEvents(eventsRef)).toEqual([
      "body",
      "beforeCompletion",
      "rollback",
      "afterRollback",
      "afterCompletion:failure"
    ])
  })
)

it.effect("wraps beforeCommit failure, rolls back, and keeps rollback lifecycle order", () =>
  Effect.gen(function* () {
    const { eventsRef, live } = yield* makeTransactionTestLive
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))
    const commitError = new Error("audit failed")

    const error = yield* transactionManager.run(
      pushEvent(eventsRef, "body").pipe(Effect.as("ok")),
      {
        beforeCommit: () =>
          pushEvent(eventsRef, "beforeCommit").pipe(
            Effect.zipRight(Effect.fail(commitError))
          ),
        beforeCompletion: pushEvent(eventsRef, "beforeCompletion"),
        afterRollback: (cause) =>
          pushEvent(
            eventsRef,
            `afterRollback:${Cause.isFailType(cause) && cause.error instanceof BeforeCommitError}`
          ),
        afterCompletion: (exit) =>
          pushEvent(eventsRef, `afterCompletion:${Exit.isFailure(exit) ? "failure" : "success"}`)
      }
    ).pipe(Effect.flip)

    expect(error).toBeInstanceOf(BeforeCommitError)
    if (!(error instanceof BeforeCommitError)) {
      throw new Error(`unexpected error: ${String(error)}`)
    }
    expect(error.cause).toBe(commitError)
    expect(yield* getEvents(eventsRef)).toEqual([
      "body",
      "beforeCommit",
      "beforeCompletion",
      "rollback",
      "afterRollback:true",
      "afterCompletion:failure"
    ])
  })
)

it.effect("logs cleanup failures without replacing committed success", () =>
  Effect.gen(function* () {
    const { eventsRef, live } = yield* makeTransactionTestLive
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))

    const result = yield* transactionManager.run(
      pushEvent(eventsRef, "body").pipe(Effect.as("ok")),
      {
        beforeCommit: () => pushEvent(eventsRef, "beforeCommit"),
        beforeCompletion: pushEvent(eventsRef, "beforeCompletion").pipe(
          Effect.zipRight(Effect.fail(new Error("beforeCompletion failed")))
        ),
        afterCommit: () =>
          pushEvent(eventsRef, "afterCommit").pipe(
            Effect.zipRight(Effect.fail(new Error("afterCommit failed")))
          ),
        afterCompletion: () =>
          pushEvent(eventsRef, "afterCompletion").pipe(
            Effect.zipRight(Effect.fail(new Error("afterCompletion failed")))
          )
      }
    )

    expect(result).toBe("ok")
    expect(yield* getEvents(eventsRef)).toEqual([
      "body",
      "beforeCommit",
      "beforeCompletion",
      "commit",
      "afterCommit",
      "afterCompletion"
    ])
  })
)

it.effect("logs afterRollback failure without replacing original failure", () =>
  Effect.gen(function* () {
    const { eventsRef, live } = yield* makeTransactionTestLive
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))
    const bodyError = new Error("body failed")

    const error = yield* transactionManager.run(
      pushEvent(eventsRef, "body").pipe(Effect.zipRight(Effect.fail(bodyError))),
      {
        beforeCompletion: pushEvent(eventsRef, "beforeCompletion"),
        afterRollback: () =>
          pushEvent(eventsRef, "afterRollback").pipe(
            Effect.zipRight(Effect.fail(new Error("afterRollback failed")))
          ),
        afterCompletion: () => pushEvent(eventsRef, "afterCompletion")
      }
    ).pipe(Effect.flip)

    expect(error).toBe(bodyError)
    expect(yield* getEvents(eventsRef)).toEqual([
      "body",
      "beforeCompletion",
      "rollback",
      "afterRollback",
      "afterCompletion"
    ])
  })
)

it.effect("maps sql transaction failures to TransactionError", () =>
  Effect.gen(function* () {
    const sqlClient = {
      withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => {
        void effect
        return Effect.fail(new SqlError({ message: "db down" }))
      }
    } as Pick<SqlClient.SqlClient, "withTransaction"> as SqlClient.SqlClient

    const live = TransactionManagerLive.pipe(
      Layer.provide(Layer.succeed(SqlClient.SqlClient, sqlClient))
    )
    const transactionManager = yield* TransactionManager.pipe(Effect.provide(live))

    const error = yield* transactionManager.run(Effect.succeed("ok")).pipe(Effect.flip)

    expect(error._tag).toBe("TransactionError")
    if (error._tag !== "TransactionError") {
      throw new Error(`unexpected error: ${error._tag}`)
    }
    expect(error.operation).toBe("runTransaction")
    expect(error.cause).toBeInstanceOf(SqlError)
    expect(error.cause).toMatchObject({
      _tag: "SqlError",
      message: "db down"
    })
  })
)

const pushEvent = (eventsRef: Ref.Ref<Array<string>>, event: string) =>
  Ref.update(eventsRef, (events) => [...events, event])
