import { Context, Data, Effect } from "effect"
import type { AppError, Todo, TodoId } from "../domain/Todo"

export class StorageError
  extends Data.TaggedError("StorageError")<{
    readonly operation: string
    readonly cause: unknown
  }>
  implements AppError
{
  readonly category = "Infrastructure"
  readonly code = "STORAGE_ERROR"
}

export class TodoRepository extends Context.Tag("TodoRepository")<
  TodoRepository,
  {
    readonly create: (todo: Todo) => Effect.Effect<Todo, StorageError>
    readonly createBatch: (
      todos: ReadonlyArray<Todo>
    ) => Effect.Effect<ReadonlyArray<Todo>, StorageError>
    readonly findAll: Effect.Effect<ReadonlyArray<Todo>, StorageError>
    readonly findById: (
      id: TodoId
    ) => Effect.Effect<Todo | undefined, StorageError>
    readonly update: (todo: Todo) => Effect.Effect<Todo, StorageError>
    readonly delete: (id: TodoId) => Effect.Effect<void, StorageError>
  }
>() {}
