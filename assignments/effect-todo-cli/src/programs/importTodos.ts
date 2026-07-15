import { Clock, Effect } from "effect"
import { createTodo } from "../domain/Todo"
import type { InvalidTodoTitle, Todo } from "../domain/Todo"
import { IdGenerator } from "../services/IdGenerator"
import { StorageError, TodoRepository } from "../services/TodoRepository"
import { TodoTitleReader } from "../services/TodoTitleReader"

export interface ImportTodosResult {
  readonly todos: ReadonlyArray<Todo>
}

export const importTodos = (
  file: string
): Effect.Effect<
  ImportTodosResult,
  InvalidTodoTitle | StorageError,
  TodoRepository | IdGenerator | TodoTitleReader
> =>
  Effect.gen(function* () {
    const repository = yield* TodoRepository
    const idGenerator = yield* IdGenerator
    const titleReader = yield* TodoTitleReader

    const titles = yield* titleReader.readTitles(file)
    const createdAt = yield* Clock.currentTimeMillis
    const todos: Array<Todo> = []

    for (const title of titles) {
      const id = yield* idGenerator.nextId
      const todo = yield* createTodo(id, title, createdAt)
      todos.push(todo)
    }

    const saved = yield* repository.createBatch(todos)

    return { todos: saved }
  })
