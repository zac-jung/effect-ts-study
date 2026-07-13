import { Context, Effect } from "effect"
import { type StorageError } from "../domain/todo.error"

export interface TransactionShape {
  readonly withTransaction: <R, E, A>(
    self: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E | StorageError, R>
}

export class Transaction extends Context.Tag("Transaction")<
  Transaction,
  TransactionShape
>() {}
