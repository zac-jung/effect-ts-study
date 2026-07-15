import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { createTodo } from "../src/domain/Todo"
import { MemoryTodoRepository } from "../src/layers/MemoryTodoRepository"
import { deleteTodo } from "../src/programs/deleteTodo"
import { doneTodo } from "../src/programs/doneTodo"
import { TodoRepository } from "../src/services/TodoRepository"

const makeSeededRepo = Effect.gen(function* () {
  const repository = yield* TodoRepository
  const todo = yield* createTodo(1, "learn Effect", 10)
  yield* repository.create(todo)
  return repository
})

it.effect("fails with TodoAlreadyCompleted when completing an already completed todo", () =>
  Effect.gen(function* () {
    const repository = yield* makeSeededRepo

    yield* doneTodo(1)
    const error = yield* doneTodo(1).pipe(Effect.flip)

    expect(error._tag).toBe("TodoAlreadyCompleted")
    if (error._tag !== "TodoAlreadyCompleted") {
      throw new Error(`unexpected error: ${error._tag}`)
    }
    expect(error.todoId).toBe(1)

    const persisted = yield* repository.findById(1)
    expect(persisted?.status).toBe("Completed")
  }).pipe(Effect.provide(MemoryTodoRepository))
)

it.effect("deletes an existing todo", () =>
  Effect.gen(function* () {
    const repository = yield* makeSeededRepo

    yield* deleteTodo(1)

    const deleted = yield* repository.findById(1)
    expect(deleted).toBeUndefined()
  }).pipe(Effect.provide(MemoryTodoRepository))
)

it.effect("fails with TodoNotFound when deleting a missing todo", () =>
  deleteTodo(999).pipe(
    Effect.provide(MemoryTodoRepository),
    Effect.flip,
    Effect.tap((error) => {
      expect(error._tag).toBe("TodoNotFound")
      if (error._tag !== "TodoNotFound") {
        throw new Error(`unexpected error: ${error._tag}`)
      }
      expect(error.todoId).toBe(999)
      return Effect.void
    })
  )
)
