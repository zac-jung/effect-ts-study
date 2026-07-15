import { Context, Data, Effect } from "effect";
import { Todo } from "../domain/Todo";

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

export class TodoRepository extends Context.Tag("TodoRepository")<
  TodoRepository,
  {
    readonly create: (todo: Todo) => Effect.Effect<Todo, StorageError>;
    readonly createBatch: (
      todos: ReadonlyArray<Todo>,
    ) => Effect.Effect<ReadonlyArray<Todo>, StorageError>;
    readonly findAll: Effect.Effect<ReadonlyArray<Todo>, StorageError>;
    readonly findById: (
      id: number,
    ) => Effect.Effect<Todo | undefined, StorageError>;
    readonly update: (todo: Todo) => Effect.Effect<Todo, StorageError>;
  }
>() {}
