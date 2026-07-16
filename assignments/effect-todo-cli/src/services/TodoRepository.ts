import { Context, Effect, Data } from "effect";
import { Todo, TodoId } from "../domain/todo";

export class TodoNotFoundError extends Data.TaggedError("TodoNotFoundError")<{
  readonly id: TodoId;
}> {}

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly message: string;
}> {}

export class TodoRepository extends Context.Tag("TodoRepository")<
  TodoRepository,
  {
    add: (todo: Todo) => Effect.Effect<Todo, StorageError>;
    list: Effect.Effect<ReadonlyArray<Todo>, StorageError>;
    done: (id: TodoId) => Effect.Effect<Todo, TodoNotFoundError | StorageError>;
  }
>() {}
