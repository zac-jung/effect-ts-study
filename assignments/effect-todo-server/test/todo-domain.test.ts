import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import {
  MAX_TODO_TITLE_LENGTH,
  TodoAlreadyCompleted,
  TodoId,
  TodoTitle,
  completeTodo,
  createTodo
} from "../src/domain/Todo"

it.effect("TodoTitle Schema trims input on decode", () =>
  Schema.decodeUnknown(TodoTitle)("  learn Effect  ").pipe(
    Effect.tap((title) => {
      expect(title).toBe("learn Effect")
      return Effect.void
    })
  )
)

it.effect("TodoTitle Schema rejects an empty trimmed title", () =>
  Schema.decodeUnknown(TodoTitle)("   ").pipe(
    Effect.flip,
    Effect.asVoid
  )
)

it.effect("TodoTitle Schema rejects a title longer than 200 chars", () =>
  Schema.decodeUnknown(TodoTitle)("x".repeat(MAX_TODO_TITLE_LENGTH + 1)).pipe(
    Effect.flip,
    Effect.asVoid
  )
)

it.effect("creates an active todo with a trimmed title", () =>
  Effect.gen(function* () {
    const todo = yield* createTodo(1, "  learn Effect  ", 123)

    expect(todo).toEqual({
      id: 1,
      title: "learn Effect",
      status: "Active",
      createdAt: 123,
      completedAt: null
    })
  })
)

it.effect("rejects an empty todo title", () =>
  createTodo(1, "   ", 123).pipe(
    Effect.flip,
    Effect.tap((error) => {
      expect(error._tag).toBe("InvalidTodoTitle")
      expect(error.code).toBe("INVALID_TODO_TITLE")
      expect(error.category).toBe("Validation")
      return Effect.void
    })
  )
)

it.effect("rejects a todo title longer than the max length", () =>
  createTodo(1, "x".repeat(MAX_TODO_TITLE_LENGTH + 1), 123).pipe(
    Effect.flip,
    Effect.tap((error) => {
      expect(error._tag).toBe("InvalidTodoTitle")
      return Effect.void
    })
  )
)

it.effect("keeps numeric TodoId compatibility", () =>
  Schema.decodeUnknown(TodoId)(101).pipe(
    Effect.tap((todoId) => {
      expect(todoId).toBe(101)
      return Effect.void
    })
  )
)

it.effect("completes an active todo once", () =>
  Effect.gen(function* () {
    const todo = yield* createTodo(1, "learn Effect", 10)
    const completed = yield* completeTodo(todo, 20)

    expect(completed).toEqual({
      id: 1,
      title: "learn Effect",
      status: "Completed",
      createdAt: 10,
      completedAt: 20
    })
  })
)

it.effect("rejects an already completed todo", () =>
  Effect.gen(function* () {
    const todo = yield* createTodo(1, "learn Effect", 10)
    const completed = yield* completeTodo(todo, 20)
    const error = yield* completeTodo(completed, 30).pipe(Effect.flip)

    expect(error).toBeInstanceOf(TodoAlreadyCompleted)
    expect(error.code).toBe("TODO_ALREADY_COMPLETED")
    expect(error.category).toBe("Conflict")
    expect(error.todoId).toBe(1)
  })
)
