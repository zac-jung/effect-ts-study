import { SqlClient } from "@effect/sql"
import { SqlError } from "@effect/sql/SqlError"
import { Cause, Effect, Layer } from "effect"
import {
  BeforeCommitError,
  TransactionError,
  TransactionManager,
  type TransactionLifecycle
} from "../services/TransactionManager"

const logLifecycleFailure = (phase: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(`Transaction lifecycle ${phase} failed`).pipe(
    Effect.annotateLogs({ phase, cause: Cause.pretty(cause) })
  )

const bestEffort = <R>(phase: string, effect: Effect.Effect<void, unknown, R>) =>
  effect.pipe(
    Effect.catchAllCause((cause) => logLifecycleFailure(phase, cause))
  )

export const TransactionManagerLive = Layer.effect(
  TransactionManager,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    return TransactionManager.of({
      run: <A, E, R, LR = never>(
        body: Effect.Effect<A, E, R>,
        lifecycle?: TransactionLifecycle<A, E, LR>
      ): Effect.Effect<A, E | TransactionError | BeforeCommitError, R | LR> => {
        const beforeCompletion = bestEffort(
          "beforeCompletion",
          lifecycle?.beforeCompletion ?? Effect.void
        )

        const insideTransaction = body.pipe(
          Effect.tap((result) =>
            lifecycle?.beforeCommit === undefined
              ? Effect.void
              : lifecycle.beforeCommit(result).pipe(
                  Effect.mapError(
                    (cause) =>
                      new BeforeCommitError({
                        cause
                      })
                  )
                )
          ),
          Effect.ensuring(beforeCompletion)
        )

        return sql.withTransaction(insideTransaction).pipe(
          Effect.mapError((error) =>
            error instanceof SqlError
              ? new TransactionError({
                  operation: "runTransaction",
                  cause: error
                })
              : error
          ),
          Effect.tap((result) =>
            lifecycle?.afterCommit === undefined
              ? Effect.void
              : bestEffort("afterCommit", lifecycle.afterCommit(result))
          ),
          Effect.tapErrorCause((cause) =>
            lifecycle?.afterRollback === undefined
              ? Effect.void
              : bestEffort(
                  "afterRollback",
                  lifecycle.afterRollback(
                    cause as Cause.Cause<E | TransactionError | BeforeCommitError>
                  )
                )
          ),
          Effect.onExit((exit) =>
            lifecycle?.afterCompletion === undefined
              ? Effect.void
              : bestEffort("afterCompletion", lifecycle.afterCompletion(exit))
          )
        )
      }
    })
  })
)
