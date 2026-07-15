import { FileSystem } from "@effect/platform"
import { Config, Effect, Layer, Schedule, Schema } from "effect"
import { TodoList } from "../domain/Todo"
import type { Todo } from "../domain/Todo"
import { StorageError, TodoRepository } from "../services/TodoRepository"

const dataPathConfig = Config.string("TODO_FILE").pipe(Config.withDefault("./todos.json"))

const mapStorageError = (operation: string) => (cause: unknown) =>
  new StorageError({ operation, cause })

export const FileTodoRepository = Layer.effect(
  TodoRepository,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dataPath = yield* dataPathConfig
    const semaphore = yield* Effect.makeSemaphore(1)

    const readTodos = Effect.gen(function* () {
      const exists = yield* fs.exists(dataPath).pipe(
        Effect.mapError(mapStorageError("exists"))
      )

      if (!exists) {
        return []
      }

      const content = yield* fs.readFileString(dataPath).pipe(
        Effect.mapError(mapStorageError("read"))
      )
      const parsed = yield* Effect.try({
        try: () => JSON.parse(content) as unknown,
        catch: mapStorageError("parse")
      })

      return yield* Schema.decodeUnknown(TodoList)(parsed).pipe(
        Effect.mapError(mapStorageError("decode"))
      )
    })

    const writeTodos = (todos: ReadonlyArray<Todo>) =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* Schema.encode(TodoList)(todos).pipe(
            Effect.mapError(mapStorageError("encode"))
          )

          const lockPath = `${dataPath}.lock`
          const tempPath = `${dataPath}.tmp`

          yield* Effect.acquireRelease(
            fs.writeFileString(lockPath, "locked").pipe(
              Effect.mapError(mapStorageError("lock"))
            ),
            () => fs.remove(lockPath).pipe(Effect.ignore)
          )

          yield* fs.writeFileString(tempPath, JSON.stringify(todos, null, 2)).pipe(
            Effect.mapError(mapStorageError("write")),
            Effect.retry(Schedule.recurs(2))
          )
          yield* fs.rename(tempPath, dataPath).pipe(
            Effect.mapError(mapStorageError("rename"))
          )
        })
      ).pipe(semaphore.withPermits(1))

    const replaceTodos = (f: (todos: ReadonlyArray<Todo>) => ReadonlyArray<Todo>) =>
      Effect.gen(function* () {
        const todos = yield* readTodos
        const nextTodos = f(todos)
        yield* writeTodos(nextTodos)

        return nextTodos
      })

    return TodoRepository.of({
      create: (todo) =>
        replaceTodos((todos) => [...todos, todo]).pipe(
          Effect.map(() => todo)
        ),
      createBatch: (todos) =>
        replaceTodos((current) => [...current, ...todos]).pipe(
          Effect.map(() => todos)
        ),
      findAll: readTodos,
      findById: (id) => readTodos.pipe(
        Effect.map((todos) => todos.find((todo) => todo.id === id))
      ),
      update: (todo) =>
        replaceTodos((todos) =>
          todos.map((current) => (current.id === todo.id ? todo : current))
        ).pipe(Effect.map(() => todo))
    })
  })
)
