import { Clock, Effect } from "effect"
import { TodoAlreadyCompleted, TodoNotFound, completeTodo } from "../domain/Todo"
import type { Todo, TodoId } from "../domain/Todo"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export interface DoneTodoResult {
  readonly todo: Todo
}

export const doneTodo = (
  id: TodoId
): Effect.Effect<
  DoneTodoResult,
  TodoNotFound | TodoAlreadyCompleted | StorageError,
  TodoRepository
> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todo = yield* repository.findById(id)

    if (todo === undefined) {
      return yield* Effect.fail(new TodoNotFound({ todoId: id }))
    }

    const completedAt = yield* Clock.currentTimeMillis
    const updated = yield* completeTodo(todo, completedAt)
    const saved = yield* repository.update(updated)

    return { todo: saved }
  })
