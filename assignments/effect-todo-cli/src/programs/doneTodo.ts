import { Effect } from "effect"
import { completeTodo, TodoNotFound } from "../domain/Todo"
import type { Todo } from "../domain/Todo"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export interface DoneTodoResult {
  readonly todo: Todo
}

export const doneTodo = (
  id: number
): Effect.Effect<
  DoneTodoResult,
  TodoNotFound | StorageError,
  TodoRepository
> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todo = yield* repository.findById(id)

    if (todo === undefined) {
      return yield* Effect.fail(new TodoNotFound({ id }))
    }

    const updated = yield* repository.update(completeTodo(todo))

    return { todo: updated }
  })
