import { it, expect } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { IdGeneratorLive } from "../src/layers/IdGenerator"
import { MemoryTodoRepository } from "../src/layers/MemoryTodoRepository"
import { addTodo } from "../src/programs/addTodo"
import { doneTodo } from "../src/programs/doneTodo"
import { importTodos } from "../src/programs/importTodos"
import { listTodos } from "../src/programs/listTodos"
import { TodoTitleReader } from "../src/services/TodoTitleReader"

const TodoTitleReaderTest = Layer.succeed(
  TodoTitleReader,
  TodoTitleReader.of({
    readTitles: () => Effect.succeed(["one", "two"])
  })
)

const TestLayer = Layer.mergeAll(
  MemoryTodoRepository,
  IdGeneratorLive,
  TodoTitleReaderTest
)

it.effect("runs todo programs with memory repository", () =>
  Effect.gen(function* () {
    const added = yield* addTodo(" first ")
    expect(added.todo).toMatchObject({
      id: 1,
      title: "first",
      isDone: false
    })

    const done = yield* doneTodo(1)
    expect(done.todo.isDone).toBe(true)

    const imported = yield* importTodos("ignored.txt")
    expect(imported.todos.map((todo) => todo.title)).toEqual(["one", "two"])

    const listed = yield* listTodos()
    expect(listed.todos.map((todo) => todo.title)).toEqual(["first", "one", "two"])
    expect(listed.todos[0]?.isDone).toBe(true)
  }).pipe(Effect.provide(TestLayer))
)
