import { Clock, Effect } from "effect"
import { createTodo } from "../domain/Todo"
import type { InvalidTodoTitle, Todo } from "../domain/Todo"
import { IdGenerator } from "../services/IdGenerator"
import { StorageError, TodoRepository } from "../services/TodoRepository"

export interface AddTodoResult {
  readonly todo: Todo
}

export const addTodo = (
  title: string
): Effect.Effect<
  AddTodoResult,
  InvalidTodoTitle | StorageError,
  TodoRepository | IdGenerator
> =>
  Effect.gen(function*() {
    const repository = yield* TodoRepository
    const idGenerator = yield* IdGenerator

    const id = yield* idGenerator.nextId
    const createdAt = yield* Clock.currentTimeMillis

    const todo = yield* createTodo(id, title, createdAt)
    const saved = yield* repository.create(todo)

    return { todo: saved }
  })
