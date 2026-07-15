import { Effect } from "effect"
import { TodoNotFound } from "../domain/Todo"
import type { TodoId } from "../domain/Todo"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export const deleteTodo = (
  id: TodoId
): Effect.Effect<void, TodoNotFound | StorageError, TodoRepository> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const todo = yield* repository.findById(id)

    if (todo === undefined) {
      return yield* Effect.fail(new TodoNotFound({ todoId: id }))
    }

    yield* repository.delete(id)
  })
