import { Effect } from "effect"
import type { Todo } from "../domain/Todo"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export interface ListTodosResult {
  readonly todos: ReadonlyArray<Todo>
}

export const listTodos = (): Effect.Effect<
  ListTodosResult,
  StorageError,
  TodoRepository
> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todos = yield* repository.findAll

    return { todos }
  })
