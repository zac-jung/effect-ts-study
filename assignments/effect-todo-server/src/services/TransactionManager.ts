import { Cause, Context, Data, Effect, Exit } from "effect"
import type { AppError } from "../domain/Todo"

export interface TransactionLifecycle<A, E = never, R = never> {
  readonly beforeCommit?: (result: A) => Effect.Effect<void, unknown, R>
  readonly beforeCompletion?: Effect.Effect<void, unknown, R>
  readonly afterCommit?: (result: A) => Effect.Effect<void, unknown, R>
  readonly afterRollback?: (
    cause: Cause.Cause<E | TransactionError | BeforeCommitError>
  ) => Effect.Effect<void, unknown, R>
  readonly afterCompletion?: (
    exit: Exit.Exit<A, E | TransactionError | BeforeCommitError>
  ) => Effect.Effect<void, unknown, R>
}

export class TransactionError
  extends Data.TaggedError("TransactionError")<{
    readonly operation: string
    readonly cause: unknown
  }>
  implements AppError
{
  readonly category = "Infrastructure"
  readonly code = "TRANSACTION_ERROR"
}

export class BeforeCommitError
  extends Data.TaggedError("BeforeCommitError")<{
    readonly cause: unknown
  }>
  implements AppError
{
  readonly category = "Infrastructure"
  readonly code = "BEFORE_COMMIT_ERROR"
}

export class TransactionManager extends Context.Tag("TransactionManager")<
  TransactionManager,
  {
    readonly run: <A, E, R, LR = never>(
      body: Effect.Effect<A, E, R>,
      lifecycle?: TransactionLifecycle<A, E, LR>
    ) => Effect.Effect<A, E | TransactionError | BeforeCommitError, R | LR>
  }
>() {}
